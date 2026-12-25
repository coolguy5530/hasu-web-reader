#!/usr/bin/env python3
"""Rebuild the ema on the club room's back pillar (wm-20241230 to wm-20250206), which no dump has, from the archive videos
(approved by the user 2026-12-24; docs/live-viewer.md, "Room dressing the recordings don't spawn").

  ray       cast rays from a fixed camera through frame pixels into 3d_stage_03 (Unity world hits and normals): where
            the plaque hangs (the pillar's face, z -1.25)
  picture   the plaque's world quad (QUAD) through each stream's fixed camera, frames warped onto it, per-pixel median
            (members pass in front; their body boxes cover the plaque in most frames, so no masking)
  glb       the median cut out to the plaque's outline and string, one unlit quad (live/recon/recon_ema_clubroom.glb)

  uv run --with trimesh --with rtree --with pygltflib --with numpy --with pillow python -I scripts/recon_ema.py ray \\
      '{"position":[0,1.3024,4.5696],"euler":[2,180,0],"fov":24.443}' 1631,366 1688,399
  uv run --with pygltflib --with numpy --with pillow python -I scripts/recon_ema.py picture <dir> wm-20241230 wm-20250113 \\
      wm-20250124 wm-20250129 wm-20250206
  uv run --with pygltflib --with numpy --with pillow python -I scripts/recon_ema.py glb <dir>/ema_median.png <out>.glb
"""
from __future__ import annotations

import io
import json
import math
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parent))  # python -I leaves the script dir off sys.path
import withmeets_tv_images as T  # noqa: E402

LIVE = T.LIVE
# the plaque and its string on the pillar's face (Unity world), 5 mm in front of it: from `ray` on wm-20241230's camera 9
X0, X1, Y0, Y1, Z = -1.735, -1.525, 1.40, 1.61, -1.245
# measured on the 320 x 320 median, in its pixels (brightness edges against the pillar, colour against the wall on the
# right); scaled to the median's size, which follows the quad's aspect
OUTLINE_SIZE = 320
PLAQUE = [(150, 151), (256, 165), (261, 276), (54, 298), (48, 185)]
STRING = (146, 50, 154, 158)


def ray(cam_json: str, pixels: list[str]) -> None:
    import trimesh
    cam = json.loads(cam_json)
    scene = trimesh.load(LIVE / "stage" / "3d_stage_03.glb", force="scene")
    mesh = scene.to_geometry()
    v = mesh.vertices.copy()
    v[:, 0] *= -1  # glTF -> Unity
    mesh = trimesh.Trimesh(v, mesh.faces[:, ::-1], process=False)
    pos, q = np.array(cam["position"]), T.euler(cam["euler"])
    t = math.tan(math.radians(cam["fov"]) / 2)
    for arg in pixels:
        px, py = map(float, arg.split(","))
        u, w = px / T.VIDEO_W * 2 - 1, 1 - py / T.VIDEO_H * 2
        d = T.qrot(q, [u * t * T.VIDEO_W / T.VIDEO_H, w * t, 1.0])
        d = d / np.linalg.norm(d)
        loc, _, tri = mesh.ray.intersects_location([pos], [d], multiple_hits=False)
        if len(loc):
            print(arg, "hit", np.round(loc[0], 4).tolist(), "dist", round(float(np.linalg.norm(loc[0] - pos)), 3),
                  "normal", np.round(mesh.face_normals[tri[0]], 3).tolist())
        else:
            print(arg, "no hit")


def picture(out: Path, lives: list[str]) -> None:
    w, h = 320, round(320 * (Y1 - Y0) / (X1 - X0))
    corners = [(X1, Y1, Z), (X0, Y1, Z), (X0, Y0, Z), (X1, Y0, Z)]  # tl tr br bl as the cameras (facing -z) see them
    out.mkdir(parents=True, exist_ok=True)
    stack = []
    for live in lives:
        ix = json.loads((LIVE / live / "index.json").read_text())
        cam = json.loads((LIVE / live / "camera.json").read_text())
        fixed = {c["index"]: c for c in ix["cameras"]}
        switch = [(r[0], r[1:]) for r in cam["switch"]]
        hls = ix["video"].split("/archive/hls/")[1].rsplit("/", 1)[0]
        mine = []
        with tempfile.TemporaryDirectory() as tmp:
            video = T.Video(hls, Path(tmp))
            end = video.segs[-1][0] + video.segs[-1][1]
            times = [t for t in np.arange(30, end - 30, 7.0) if (s := T.value_at(switch, t)) and s[0] == 1
                     and s[1] in fixed and not T.value_at(ix.get("covers") or [], t, "")]
            for t in times[:: max(1, len(times) // 60)]:
                f = fixed[T.value_at(switch, t)[1]]
                pts = [T.project(c, np.array(f["position"]), T.euler(f["euler"]), f["fov"]) for c in corners]
                if any(p is None for p in pts) or (frame := video.frame(t)) is None:
                    continue
                warped = frame.transform((w, h), Image.PERSPECTIVE, T.perspective_coeffs(pts, w, h), Image.BICUBIC)
                mine.append(np.asarray(warped, np.float32))
        if mine:
            Image.fromarray(np.median(np.stack(mine), axis=0).clip(0, 255).astype(np.uint8)).save(out / f"per_{live}.png")
        stack += mine
        print(live, "frames", len(mine), "of", len(times), flush=True)
    arr = np.stack(stack)
    med = np.median(arr, axis=0)
    err = np.abs(arr - med).mean(axis=(1, 2, 3))
    keep = err <= 2 * np.median(err) + 1  # frames that aren't this view (cuts, zooms) disagree everywhere
    Image.fromarray(np.median(arr[keep], axis=0).clip(0, 255).astype(np.uint8)).save(out / "ema_median.png")
    print("kept", int(keep.sum()), "of", len(arr), "->", out / "ema_median.png")


def glb(median: Path, out: Path) -> None:
    import pygltflib
    src = Image.open(median).convert("RGB")
    w, h = src.size
    sx, sy = w / OUTLINE_SIZE, h / OUTLINE_SIZE
    mask = Image.new("L", (w, h), 0)  # alphaMode MASK: a hard cut, so a plain mask at the picture's size
    d = ImageDraw.Draw(mask)
    d.polygon([(x * sx, y * sy) for x, y in PLAQUE], fill=255)
    d.rectangle([STRING[0] * sx, STRING[1] * sy, STRING[2] * sx, STRING[3] * sy], fill=255)
    rgba = src.copy()
    rgba.putalpha(mask)
    buf = io.BytesIO()
    rgba.save(buf, "PNG")
    png = buf.getvalue()
    # the quad in glTF space (x mirrored); u = 0 at Unity X1, the picture's left as the cameras see it
    pos = np.array([[-X1, Y1, Z], [-X0, Y1, Z], [-X0, Y0, Z], [-X1, Y0, Z]], np.float32)
    nrm = np.array([[0, 0, 1]] * 4, np.float32)
    uv = np.array([[0, 0], [1, 0], [1, 1], [0, 1]], np.float32)
    idx = np.array([0, 3, 2, 0, 2, 1], np.uint16)
    parts = [pos, nrm, uv, idx]
    offsets = np.cumsum([0] + [a.nbytes for a in parts]).tolist()
    blob = b"".join(a.tobytes() for a in parts)
    img_at = len(blob)
    blob += png
    blob += b"\0" * (-len(blob) % 4)
    G = pygltflib
    g = G.GLTF2(
        asset=G.Asset(generator="hasu-web-reader scripts/recon_ema.py (rebuilt from the archive videos)"),
        extensionsUsed=["KHR_materials_unlit"],
        scenes=[G.Scene(nodes=[0])], scene=0,
        nodes=[G.Node(name="recon_ema_clubroom", mesh=0)],
        meshes=[G.Mesh(name="ema", primitives=[G.Primitive(attributes=G.Attributes(POSITION=0, NORMAL=1, TEXCOORD_0=2),
                                                           indices=3, material=0)])],
        materials=[G.Material(name="ema", alphaMode="MASK", alphaCutoff=0.5, doubleSided=True,
                              pbrMetallicRoughness=G.PbrMetallicRoughness(baseColorTexture=G.TextureInfo(index=0),
                                                                          metallicFactor=0, roughnessFactor=1),
                              extensions={"KHR_materials_unlit": {}})],
        textures=[G.Texture(source=0, sampler=0)], samplers=[G.Sampler(magFilter=9729, minFilter=9987)],
        images=[G.Image(bufferView=4, mimeType="image/png")],
        buffers=[G.Buffer(byteLength=len(blob))],
        bufferViews=[*(G.BufferView(buffer=0, byteOffset=o, byteLength=a.nbytes, target=34963 if a is idx else 34962)
                       for o, a in zip(offsets, parts)),
                     G.BufferView(buffer=0, byteOffset=img_at, byteLength=len(png))],
        accessors=[G.Accessor(bufferView=0, componentType=5126, count=4, type="VEC3",
                              min=pos.min(0).tolist(), max=pos.max(0).tolist()),
                   G.Accessor(bufferView=1, componentType=5126, count=4, type="VEC3"),
                   G.Accessor(bufferView=2, componentType=5126, count=4, type="VEC2"),
                   G.Accessor(bufferView=3, componentType=5123, count=6, type="SCALAR")])
    g.set_binary_blob(blob)
    out.parent.mkdir(parents=True, exist_ok=True)
    g.save_binary(str(out))
    print("wrote", out, len(blob), "bytes")


if __name__ == "__main__":
    cmd, *rest = sys.argv[1:] or ["-h"]
    if cmd == "ray":
        ray(rest[0], rest[1:])
    elif cmd == "picture":
        picture(Path(rest[0]), rest[1:])
    elif cmd == "glb":
        glb(Path(rest[0]), Path(rest[1]))
    else:
        print(__doc__)
