#!/usr/bin/env python3
"""School Idol Stage's stage backgrounds for the browser (docs/school-idol-stage.md): quest_bg_<BackGroundId>.

  uv run --group data scripts/export_stage_background.py [<id> ...]    # default: every set in build_stage_data.py
  uv run --group data scripts/export_stage_background.py --venues [<id> ...]   # their venue pictures only (below)

QuestLiveBackground.Initialize (0x42E4704) puts the prefab on the live's StageCanvas: a RawImage and a few particle
systems that play as soon as they're there. Writes public/assets/live/idol-stage/bg/<id>.json and bg/<id>/<texture>.webp:
  {"image": {"tex", "pos", "size", "uv", "color"} (canvas units from the canvas's center),
   "systems": [src/live/particles.ts's SystemJson, placed in canvas units], "meshes"}
"""

from __future__ import annotations

import json
import sys

from build_live_index import DATA
from build_stage_data import OUT as DATA_OUT
from card_details import ROOT
from export_live_effects import Prefab, material_props, mm, r6, system
from glb_webp_textures import save_webp
from unity_assets import BundleIndex

OUT = ROOT / "public" / "assets" / "live" / "idol-stage" / "bg"
# Unity's built-in Mobile/Particles/Additive: texture × the particle's colour (no tint), Blend SrcAlpha One, Cull Off
ADDITIVE = "Mobile/Particles/Additive"


URP_UNLIT = "Universal Render Pipeline/Particles/Unlit"
# "unity default resources": a 1 x 1 square facing -z
QUAD_ID = 10210
QUAD = {"position": [-0.5, -0.5, 0, 0.5, -0.5, 0, -0.5, 0.5, 0, 0.5, 0.5, 0], "uv": [0, 0, 1, 0, 0, 1, 1, 1], "index": [0, 3, 1, 3, 0, 2]}


def wrap(tex, st) -> dict:
    """{"wrap": [u, v]} (TextureWrapMode: 0 repeat, 1 clamp, 2 mirror) for a texture a material takes past its edges, else nothing."""
    su, sv, ou, ov = st
    if all(-0.01 <= v <= 1.01 for v in (ou, ou + su, ov, ov + sv)):
        return {}
    t = tex.m_TextureSettings
    return {"wrap": [t.m_WrapU, t.m_WrapV]}


def additive(renderer, textures: dict) -> dict:
    """Two shaders, one result: texture x particle colour, added by its alpha. URP's Particles/Unlit is only ever used here as
    an additive, double-sided transparent surface with a white base colour and none of its features on."""
    d = renderer.read().m_Materials[0].deref().read_typetree()
    p = d["m_SavedProperties"]
    f, c = dict(p["m_Floats"]), dict(p["m_Colors"])
    urp = renderer.read().m_Materials[0].read().m_Shader.read().m_ParsedForm.m_Name == URP_UNLIT
    slot = "_BaseMap" if urp else "_MainTex"
    m = material_props(renderer, textures, (slot,))
    if m["shader"] != (URP_UNLIT if urp else ADDITIVE) or urp and (
            (f["_SrcBlend"], f["_DstBlend"], f["_ZWrite"], f["_Cull"], f["_ColorMode"]) != (5, 1, 0, 0, 0) or set(c["_BaseColor"].values()) != {1.0}
            or d["m_ValidKeywords"] != ["_SURFACE_TYPE_TRANSPARENT"]):
        raise SystemExit(f"{m['name']}: shader {m['shader']} isn't ported")
    tex, st = m["tex"][slot]
    return {"name": m["name"], "shader": ADDITIVE, "tex": tex, "st": st, "emissionTex": None, "base": [1, 1, 1, 1], "emission": None,
            "src": 5, "dst": 1, "cutoff": None, "cull": 0, **(wrap(textures[tex], st) if tex else {})}


def background(index: BundleIndex, bg: int) -> dict:
    env, start = index.load_closure(f"quest_bg_{bg}")
    own = [o for o in env.objects if o.assets_file.parent.name == start]

    class Only:  # the prefab's own objects: path ids aren't unique across bundles
        objects = own

    pf, textures, meshes, systems = Prefab(Only), {}, {}, []
    rects = {o.path_id: o.read_typetree() for o in own if o.type.name == "RectTransform"}
    root = next(r for r in rects.values() if not r["m_Father"]["m_PathID"])
    if any(root["m_AnchoredPosition"].values()) or set(root["m_LocalScale"].values()) != {1.0}:
        raise SystemExit(f"{bg}: the prefab's root isn't where expected: {root}")
    image = None
    for pid, r in rects.items():
        if r is root:
            continue
        mb = next(o for o in own if o.type.name == "MonoBehaviour" and o.read_typetree()["m_GameObject"]["m_PathID"] == r["m_GameObject"]["m_PathID"])
        t = mb.read_typetree()
        if image or "m_UVRect" not in t or r["m_Father"]["m_PathID"] not in rects or r["m_Children"]:
            raise SystemExit(f"{bg}: a canvas object other than one RawImage, not handled")
        half = {"x": 0.5, "y": 0.5}
        if r["m_AnchorMin"] != half or r["m_AnchorMax"] != half or r["m_Pivot"] != half:
            raise SystemExit(f"{bg}: the image's anchors aren't centered")
        tex = mb.read().m_Texture.read()
        textures[tex.m_Name] = tex
        image = {"tex": tex.m_Name, "pos": [r6(v) for v in r["m_AnchoredPosition"].values()], "size": [r6(v) for v in r["m_SizeDelta"].values()],
                 "uv": [r6(v) for v in t["m_UVRect"].values()], "color": [r6(v) for v in t["m_Color"].values()]}
    for go in pf.go:
        c = pf.components(go)
        ps, ren = c.get("ParticleSystem"), c.get("ParticleSystemRenderer")
        if ps is None or not ren.read_typetree()["m_Enabled"]:
            continue
        rt, d = ren.read_typetree(), ps.read_typetree()
        if rt["m_SortingLayerID"] or rt["m_SortingOrder"] or not d["playOnAwake"] or d["simulationSpeed"] not in (1, 2):
            raise SystemExit(f"{bg}: a system's sorting, start or speed isn't the usual one")
        tp = pf.go_tr[go]
        if not all(pf.tt[pf.gid(t)]["m_IsActive"] for t in pf.chain(tp)):
            continue
        if not rt["m_Materials"] or not rt["m_Materials"][0]["m_PathID"]:
            print(f"  {pf.path(tp)}: no material, emission {'on' if d['EmissionModule']['enabled'] else 'off'}, left out")
            continue
        by_pid = dict(pf.by_pid)
        mesh = ren.read().m_Mesh
        # Unity's own Quad is in no bundle, and can be read
        quad = rt["m_RenderMode"] == 4 and mesh.m_PathID == QUAD_ID and mesh.m_FileID != 0
        if rt["m_RenderMode"] == 4 and not quad and mesh and mesh.m_PathID and not mesh.deref().read_typetree()["m_IsReadable"]:
            # Unity draws mesh particles on the CPU, from a readable mesh, or instanced on the GPU, with a shader made for it
            # (additive() lets through only one that isn't). With neither it draws nothing: the game's light shafts, glow and
            # flare never show (Unity 2022.3 with these bundles, 2026-12-24)
            print(f"  {pf.path(tp)}: a mesh the game can't draw, left out")
            additive(ren, {})
            continue
        if rt["m_RenderMode"] == 4 and mesh and mesh.m_PathID and not quad:
            by_pid[mesh.m_PathID] = mesh.deref()
        # (exported with the shader's own values; system() looks for URP particle properties)
        s = system(pf, tp, ps, ren, [[0.0, None]], {}, meshes, by_pid)
        if d["simulationSpeed"] == 2:
            s["steps"] = 2
        # Pivot and Flip on a mesh particle: each corner is moved by the pivot, then flipped, before its size and rotation
        # (BakeMesh in Unity 2022.3, 2026-12-24). Every Flip here is 0 or 1, so all of a system's particles go the same way.
        pivot, flip = list(rt["m_Pivot"].values()), list(rt["m_Flip"].values())
        if any(pivot) or any(flip):
            if not quad or set(flip) - {0.0, 1.0}:
                raise SystemExit(f"{s['path']}: a pivot or flip on something other than a whole system of quads")
            s["unported"] = [u for u in s.get("unported", []) if u != "renderer pivot / flip"]
        if quad:
            name = "Quad" + (f" {[r6(v) for v in pivot]} {flip}" if any(pivot) or any(flip) else "")
            q = QUAD["position"]
            meshes[name] = {**QUAD, "position": [r6((v + pivot[k % 3]) * (-1 if flip[k % 3] else 1)) for k, v in enumerate(q)]}
            s["renderer"]["mesh"] = name
        s["material"] = additive(ren, textures)
        i = d["InitialModule"]
        if i["rotation3D"]:
            s["rotationX"], s["rotationY"] = mm(i["startRotationX"]), mm(i["startRotationY"])
        if rt["m_MinParticleSize"]:
            s["renderer"]["minSize"] = r6(rt["m_MinParticleSize"])
        s["unported"] = [u for u in s.get("unported", []) if u != "opaque surface" and not (u.startswith("renderer min") and not rt["m_CameraVelocityScale"])]
        print(f"  {s['path']}: mode {rt['m_RenderMode']} align {rt['m_RenderAlignment']} max {s['max']} sim {s['sim']} scaling {s['scaling']}"
              f" prewarm {s['prewarm']} scale {s['scale']}" + (f" NOT PORTED {s['unported']}" if s["unported"] else ""))
        systems.append(s)
    out = OUT / str(bg)
    out.mkdir(parents=True, exist_ok=True)
    for name, t in textures.items():
        save_webp(t.image, out / f"{name}.webp")
    return {"image": image, "systems": systems, "meshes": meshes}


def venue(index: BundleIndex, bg: int) -> None:
    """The venue's picture at the top of the LIVE準備 window (QuestLiveStandbyStageView.Init 0x4040D1C: imageStageBack, from
    LiveStagesRecord.GetLiveStageBackgroundAssetAddress 0x4ECB8B8, `live_stage_image_<BackGroundId:D6>`): bg/<id>/<that>.webp."""
    name = f"live_stage_image_{bg:06d}"
    env = index.load_env(name)
    sprite = next((o.read() for o in env.objects if o.type.name == "Sprite" and o.peek_name() == name), None)
    if sprite is None:
        raise SystemExit(f"{bg}: no sprite {name}")
    out = OUT / str(bg)
    out.mkdir(parents=True, exist_ok=True)
    # a picture shown at most 980 units wide (360 px on a phone): lossy, as the Quest Live maps are (export_stage_maps.py), not save_webp's
    # lossless, which made the 28 of them 14 MB
    img = sprite.image
    (img if img.mode == "RGBA" and img.getextrema()[3][0] < 255 else img.convert("RGB")).save(out / f"{name}.webp", "WEBP", quality=80, method=6)
    print(f"  {name}: {img.size[0]} x {img.size[1]}")


if __name__ == "__main__":
    index = BundleIndex(DATA / ".inspect-tmp" / "ios_index.jsonl")
    args = [a for a in sys.argv[1:] if a != "--venues"]
    for bg in [int(a) for a in args] or sorted({v["bg"] for v in json.loads((DATA_OUT / "sections.json").read_text())["lives"].values()}):
        if "--venues" in sys.argv:
            venue(index, bg)
            continue
        print(bg)
        d = background(index, bg)
        (OUT / f"{bg}.json").write_text(json.dumps(d, ensure_ascii=False, separators=(",", ":")))
