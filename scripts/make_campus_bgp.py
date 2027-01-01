#!/usr/bin/env python3
"""The Bloom Garden Party field stage's two sets the reference leaves out, for the campus walk (the three.js port's item
28b, D8; beta only, D5): `live/campus-mirror/bgp/bgp-sets.glb`, read by src/campus/fieldStage.ts, from the private backup
of the 蓮を散歩 mirror.

Not from the game: the game has no outdoor Bloom Garden Party stage (docs/data-not-from-the-dump.md, the campus walk's
field stage). Since 2026-12-31 (#948) the stage, the open set and the festival are the reference's own outdoor scene's
(referenceOutdoor.ts); its scene marks these two `never`, so they come from the mirror's raw scene here:
- the opening set's picture (`live-theme`) and the closed curtain (`live-sceneB`), the site's sceneStates' own pieces.

This is hasu-campus's tools/make_bgp.py (its Local/bgp.bin, for its Unity walk's BloomGardenPartyMirror), moved here
when hasu-campus was wound down (2026-12-31), for these two pieces: the same selection and colours, written in the walk's
space instead of Unity's.
- Where: the mirror's raw scene (scene/raw: scene.json and its gzip packs) is our stage 38 export's space (glTF, the
  walk's) moved (0, +1.28, −6.30) (src/campus/referenceSpace.ts REF_TO_WALK; hasu-campus #182 found the 1.28 m, #217
  the 6.30 m), so each point becomes (x, y − 1.28, z + 6.30); no mirroring (that was for Unity). A mesh drawn in several
  pieces (the site split big ones for culling) is one mesh.
- Colours, as the site's shaders give them by day, without shadows (its day light: `light()` with its m1 material's
  uniforms, occlusion 1): the stage's `pigment` × light × its daytime occlusion (`baked`.y, as 0.48 + 0.64 × it), or
  `tone` × light; the picture's light × 0.45 plus its glow (the site's Cb), halved to fit a byte (MirrorUnlit doubles
  it); then the mirror viewer's tone curve to the screen (its pipeline's `tone()`).
- UVs as glTF has them (the picture's top row at v 0): where three.js uploads the site's texture flipped (its `flipY`),
  v is turned to 1 − v. make_bgp.py wrote Unity's (the top row at v 1), which the walk drew upside down until this.

Sizes: positions as 16-bit integers over each piece's box (the node's translation and one scale undo it;
KHR_mesh_quantization), normals as bytes, the picture as lossless WebP (glb_webp_textures.py). Each piece is a node whose
extras hold its name, group (1 the opening set, 2 the closed curtain), shading (0 colour, 1 texture), texture (glTF
texture index or -1), collides and cut (BloomGardenPartyMirror's numbering).

Usage: uv run --with pygltflib --with pillow --with numpy python -I scripts/make_campus_bgp.py \\
           [--mirror ~/.cache/hasu-campus/site-mirror-backup] [--out public/assets/live/campus-mirror/bgp]
The file is private (the mirror's backup): never commit it; it's served on the beta only.
"""
from __future__ import annotations

import argparse
import gzip
import json
import math
import struct
import sys
import zlib
from array import array
from pathlib import Path

import numpy as np
import pygltflib as G

sys.path.insert(0, str(Path(__file__).resolve().parent))  # python -I leaves the script dir off sys.path

# the mirror's space → the walk's (src/campus/referenceSpace.ts REF_TO_WALK)
REF_TO_WALK = (0.0, -1.28, 6.3)
# the site's day (its m1 material's uniforms)
SUN_DIR = (-0.561782291626881, 0.7248803762927497, 0.3986842069610123)
SUN = (0.86, 0.8, 0.66)
SKY = (0.325, 0.426, 0.57)
GROUND = (0.25, 0.287, 0.263)

# BloomGardenPartyMirror's groups and shadings
OPENING, CLOSED = 1, 2
COLOUR, TEXTURE = 0, 1
# the two sets: group, whether she collides with it
SETS = {"live-theme": (OPENING, True), "live-sceneB": (CLOSED, True)}
# the pictures' materials (the site's Cb): the light's share, their glow, the alpha cut
PICTURES = {"m113": (0.45, 0.62, 0.3), "m114": (0.45, 0.62, 0.3), "m115": (0.45, 0.46, 0.3), "m116": (0.45, 0.4, 0.3)}

FLOAT, BYTE, UBYTE, SHORT, USHORT, UINT = 5126, 5120, 5121, 5122, 5123, 5125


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


def smoothstep(a, b, x):
    t = max(0.0, min(1.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


def light(n):
    """The site's light() by day on a surface facing n, without shadows."""
    d = smoothstep(-0.08, 0.42, n[0] * SUN_DIR[0] + n[1] * SUN_DIR[1] + n[2] * SUN_DIR[2])
    up = n[1] * 0.5 + 0.5
    vertical = 1 - abs(n[1])
    fill = (0.078, 0.093, 0.117)
    return tuple(GROUND[i] + (SKY[i] - GROUND[i]) * up + vertical * (1 - d) * fill[i] + SUN[i] * d for i in range(3))


def tone(v):
    """The mirror's viewer's tone curve (its pipeline's `tone()`, exposure 1): a shoulder over 0.78, then gamma 2.2 to the
    screen. MirrorUnlit takes the colours it's given as the screen's."""
    if v > 0.78:
        v = 0.78 + 0.30 * (1 - math.exp(-(v - 0.78) / 0.30))
    return max(v, 0.0) ** (1 / 2.2)


def byte(v):
    return max(0, min(255, int(round(v * 255))))


def screen(r, g, b):
    return bytes((byte(tone(r)), byte(tone(g)), byte(tone(b)), 255))


def unit(x, y, z):
    l = math.sqrt(x * x + y * y + z * z) or 1.0
    return x / l, y / l, z / l


def png(width: int, height: int, rgba: bytes) -> bytes:
    """A PNG of rows top to bottom (the raw texture's first row first)."""
    rows = b"".join(b"\x00" + rgba[y * width * 4:(y + 1) * width * 4] for y in range(height))
    chunk = lambda kind, data: struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(rows, 6)) + chunk(b"IEND", b""))


class Mesh:
    def __init__(self, name, group, shading, texture=-1, collides=False, cut=0.0):
        self.name, self.group, self.shading, self.texture, self.collides, self.cut = name, group, shading, texture, collides, cut
        self.verts, self.norms, self.cols, self.uvs = array("f"), array("f"), bytearray(), array("f")
        self.tris = array("I")

    @property
    def count(self):
        return len(self.verts) // 3


class Scene:
    def __init__(self, raw: Path):
        self.raw = raw
        self.scene = json.loads((raw / "scene.json").read_text(encoding="utf-8"))
        self.packs = Packs(raw)
        self.mats = {m["id"]: m for m in self.scene["mats"]}
        self.textures: list[tuple[str, bytes, bool]] = []

    def attr(self, geo, name):
        a = geo["attrs"].get(name)
        b = self.packs.read(a["file"]) if a else None
        return floats(b) if b else None

    def index(self, geo):
        b = self.packs.read(geo["index"]["file"]) if geo.get("index") else None
        if b is None:
            return None
        t = array("I")
        t.frombytes(b)
        return t

    def texture(self, mat_id) -> int:
        """The material's map, added to the file once (its index there)."""
        tid = self.mats[mat_id]["uniforms"]["map"]["tex"]
        for i, (name, _, _) in enumerate(self.textures):
            if name == tid:
                return i
        t = self.scene["texs"][tid]
        path = self.raw / "tex" / f"{tid}.png"
        packed = self.packs.read(t["file"]) if not path.exists() and t.get("file") else None
        if path.exists():
            data = path.read_bytes()
        elif packed is not None and t["file"].endswith(".png"):
            data = packed
        elif packed is not None and len(packed) == t["w"] * t["h"] * 4:
            data = png(t["w"], t["h"], packed)  # (its raw RGBA)
        else:
            sys.exit(f"make_campus_bgp: no picture for {tid} ({t.get('file')}) in the mirror's scene")
        # (three.js uploads a texture with flipY bottom row first: its picture's top row is at v 1, glTF's at v 0)
        self.textures.append((tid, data, bool(t["flipY"])))
        return len(self.textures) - 1

    def meshes(self, name):
        return [m for m in self.scene["meshes"] if m["name"] == name]


def stage_colour(sc, geo):
    if "pigment" not in geo["attrs"]:
        tones = sc.attr(geo, "tone")

        def toned(i, n):
            r, g, b, k = tones[4 * i:4 * i + 4]
            if int(k + 0.5) == 5:
                # (its glow: lamps, lanterns' paper)
                return screen(r * 0.95, g * 0.95, b * 0.95)
            l = light(n)
            return screen(r * l[0], g * l[1], b * l[2])
        return toned
    pigment, baked = sc.attr(geo, "pigment"), sc.attr(geo, "baked")

    def colour(i, n):
        l = light(n)
        ao = 0.48 + 0.64 * baked[4 * i + 1]
        return screen(pigment[3 * i] * l[0] * ao, pigment[3 * i + 1] * l[1] * ao, pigment[3 * i + 2] * l[2] * ao)
    return colour


def picture_colour(mat_id):
    share, glow, _ = PICTURES[mat_id]
    # (the light on the picture, halved to fit a byte: the shader takes the picture to linear, doubles this, and tones it)
    return lambda i, n: bytes([byte((l * share + glow) / 2) for l in light(n)] + [255])


def set_mesh(sc: Scene, name, group, collides) -> Mesh:
    """One mesh of every draw named `name` (the same geometry drawn in pieces: its vertices once, every draw's triangles)."""
    meshes = sc.meshes(name)
    if not meshes:
        sys.exit(f"make_campus_bgp: no {name} in the mirror's scene")
    mat = meshes[0]["mat"][0]
    if any(m["mat"] != [mat] for m in meshes):
        sys.exit(f"make_campus_bgp: {name} is drawn with more than one material")
    # (what this copies: each draw whole, once, where its matrix puts it, its normals by that matrix)
    for m in meshes:
        scale = [math.hypot(*m["m"][4 * c:4 * c + 3]) for c in range(3)]
        if m.get("inst") or m.get("im") or (m.get("dr") or [0, -1])[:2] != [0, -1] or max(scale) - min(scale) > 1e-4:
            sys.exit(f"make_campus_bgp: {name} is instanced, drawn in part or scaled unevenly (this copies whole draws)")
    out = Mesh(name, group, TEXTURE, sc.texture(mat), collides, PICTURES[mat][2]) if mat in PICTURES else \
        Mesh(name, group, COLOUR, -1, collides)
    flip = out.texture >= 0 and sc.textures[out.texture][2]
    by_positions: dict[str, list] = {}
    for mesh in meshes:
        by_positions.setdefault(sc.scene["geos"][mesh["geo"]]["attrs"]["position"]["file"], []).append(mesh)
    for draws in by_positions.values():
        mesh = draws[0]
        geo = sc.scene["geos"][mesh["geo"]]
        colour = picture_colour(mat) if mat in PICTURES else stage_colour(sc, geo)
        pos, nrm, uv = sc.attr(geo, "position"), sc.attr(geo, "normal"), sc.attr(geo, "uv")
        m = mesh["m"]
        base = out.count
        for i in range(len(pos) // 3):
            x, y, z = mul(m, pos[3 * i], pos[3 * i + 1], pos[3 * i + 2])
            out.verts.extend((x + REF_TO_WALK[0], y + REF_TO_WALK[1], z + REF_TO_WALK[2]))
            n = unit(*mul(m, nrm[3 * i], nrm[3 * i + 1], nrm[3 * i + 2], 0.0)) if nrm else (0.0, 1.0, 0.0)
            out.norms.extend(n)
            out.cols += colour(i, n)
            if out.shading == TEXTURE:
                u, v = (uv[2 * i], uv[2 * i + 1]) if uv else (0.0, 0.0)
                out.uvs.extend((u, 1 - v if flip else v))
        for d in draws:
            idx = sc.index(sc.scene["geos"][d["geo"]]) or array("I", range(len(pos) // 3))
            out.tris.extend(base + t for t in idx[:len(idx) - len(idx) % 3])
    return out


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


def write_glb(textures, meshes: list[Mesh], out_dir: Path) -> Path:
    o = Out()
    g = o.g
    g.samplers = [G.Sampler(magFilter=9729, minFilter=9987, wrapS=33071, wrapT=33071)]  # Clamp, as BloomGardenPartyMirror's
    for name, data, _ in textures:
        g.images.append(G.Image(name=name, mimeType="image/png", bufferView=o.view(data)))
        g.textures.append(G.Texture(name=name, source=len(g.images) - 1, sampler=0))
    for m in meshes:
        pos = np.frombuffer(m.verts, "<f4").reshape(-1, 3).astype(np.float64)
        lo, hi = pos.min(axis=0), pos.max(axis=0)
        # one scale for all three axes: a non-uniform one would bend the normals through the node's normal matrix
        mid, half = (lo + hi) / 2, max(float(((hi - lo) / 2).max()), 1e-6)
        q = np.round((pos - mid) / half * 32767).clip(-32767, 32767).astype("<i2")
        attrs = {"POSITION": o.accessor(q, SHORT, "VEC3", normalized=True, minmax=True)}
        nrm = np.frombuffer(m.norms, "<f4").reshape(-1, 3).astype(np.float64)
        nrm /= np.linalg.norm(nrm, axis=1, keepdims=True) + 1e-12
        attrs["NORMAL"] = o.accessor(np.round(nrm * 127).astype("i1"), BYTE, "VEC3", normalized=True)
        attrs["COLOR_0"] = o.accessor(np.frombuffer(bytes(m.cols), "u1").reshape(-1, 4), UBYTE, "VEC4", normalized=True)
        if m.shading == TEXTURE:
            attrs["TEXCOORD_0"] = o.accessor(np.frombuffer(m.uvs, "<f4").reshape(-1, 2), FLOAT, "VEC2")
        tri = np.frombuffer(m.tris, "<u4")
        it = UINT if len(pos) > 65535 else USHORT
        idx = o.accessor(tri.astype("<u4" if it == UINT else "<u2"), it, "SCALAR", target=34963)
        extras = {"name": m.name, "group": m.group, "shading": m.shading, "texture": m.texture,
                  "collides": m.collides, "cut": round(m.cut, 6)}
        g.meshes.append(G.Mesh(name=m.name, primitives=[G.Primitive(attributes=G.Attributes(**attrs), indices=idx, mode=4)]))
        # the node undoes the quantization: position = mid + half × q / 32767 (its extras: GLTFLoader's userData)
        g.nodes.append(G.Node(name=m.name, mesh=len(g.meshes) - 1, translation=[float(x) for x in mid], scale=[half] * 3,
                              extras=extras))
        g.scenes[0].nodes.append(len(g.nodes) - 1)
    g.buffers = [G.Buffer(byteLength=len(o.blob))]
    g.set_binary_blob(bytes(o.blob))
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / "bgp-sets.glb"
    g.save_binary(str(path))
    from glb_webp_textures import convert as webp
    _, before, after, n = webp(str(path), str(path))
    print(f"{n} textures as lossless WebP: {before / 1e6:.1f} -> {after / 1e6:.1f} MB")
    return path


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--mirror", type=Path, default=Path.home() / ".cache" / "hasu-campus" / "site-mirror-backup",
                    help="the private backup of the 蓮を散歩 mirror (its site/scene/raw is read)")
    ap.add_argument("--out", type=Path, default=Path("public/assets/live/campus-mirror/bgp"))
    a = ap.parse_args()
    sc = Scene(a.mirror / "site" / "scene" / "raw")
    meshes = [set_mesh(sc, name, group, collides) for name, (group, collides) in SETS.items()]
    for m in meshes:
        xs, zs = m.verts[0::3], m.verts[2::3]
        print(f"{m.name:12} {m.count:6} verts {len(m.tris) // 3:6} tris  x {min(xs):7.2f}..{max(xs):7.2f}  z {min(zs):6.2f}..{max(zs):6.2f}")
    path = write_glb(sc.textures, meshes, a.out)
    print(f"-> {path} ({path.stat().st_size / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
