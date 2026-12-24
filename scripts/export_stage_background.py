#!/usr/bin/env python3
"""School Idol Stage's stage backgrounds for the browser (docs/school-idol-stage.md): quest_bg_<BackGroundId>.

  uv run --group data scripts/export_stage_background.py [<id> ...]    # default: every set in build_stage_data.py

QuestLiveBackground.Initialize (0x42E4704) puts the prefab on the live's StageCanvas: a RawImage and a few particle
systems that play as soon as they're there. Writes public/assets/idol-stage/bg/<id>.json and bg/<id>/<texture>.webp:
  {"image": {"tex", "pos", "size", "uv", "color"} (canvas units from the canvas's center),
   "systems": [src/live/particles.ts's SystemJson, placed in canvas units], "meshes"}
"""

from __future__ import annotations

import json
import sys

from build_live_index import DATA
from build_stage_data import SETS, build
from card_details import ROOT
from export_live_effects import Prefab, material_props, mm, r6, system
from glb_webp_textures import save_webp
from unity_assets import BundleIndex

OUT = ROOT / "public" / "assets" / "idol-stage" / "bg"
# Unity's built-in Mobile/Particles/Additive: texture × the particle's colour (no tint), Blend SrcAlpha One, Cull Off
ADDITIVE = "Mobile/Particles/Additive"


def additive(renderer, textures: dict) -> dict:
    m = material_props(renderer, textures, ("_MainTex",))
    if m["shader"] != ADDITIVE:
        raise SystemExit(f"{m['name']}: shader {m['shader']} isn't ported")
    tex, st = m["tex"]["_MainTex"]
    return {"name": m["name"], "shader": ADDITIVE, "tex": tex, "st": st, "emissionTex": None, "base": [1, 1, 1, 1], "emission": None,
            "src": 5, "dst": 1, "cutoff": None, "cull": 0}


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
        if rt["m_SortingLayerID"] or rt["m_SortingOrder"] or not d["playOnAwake"] or d["simulationSpeed"] != 1:
            raise SystemExit(f"{bg}: a system's sorting, start or speed isn't the usual one")
        tp = pf.go_tr[go]
        if not all(pf.tt[pf.gid(t)]["m_IsActive"] for t in pf.chain(tp)):
            continue
        by_pid = dict(pf.by_pid)
        mesh = ren.read().m_Mesh
        if rt["m_RenderMode"] == 4 and mesh and mesh.m_PathID and not mesh.deref().read_typetree()["m_IsReadable"]:
            # Unity draws mesh particles on the CPU, from a readable mesh, or instanced on the GPU, with a shader made for it
            # (additive() lets through only one that isn't). With neither it draws nothing: the game's light shafts, glow and
            # flare never show (Unity 2022.3 with these bundles, 2026-12-24)
            print(f"  {pf.path(tp)}: a mesh the game can't draw, left out")
            additive(ren, {})
            continue
        if rt["m_RenderMode"] == 4 and mesh and mesh.m_PathID:
            by_pid[mesh.m_PathID] = mesh.deref()
        # (exported with the shader's own values; system() looks for URP particle properties)
        s = system(pf, tp, ps, ren, [[0.0, None]], {}, meshes, by_pid)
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


if __name__ == "__main__":
    index = BundleIndex(DATA / ".inspect-tmp" / "ios_index.jsonl")
    for bg in [int(a) for a in sys.argv[1:]] or sorted({build(n, s)["stage"]["bg"] for n, s in SETS.items()}):
        print(bg)
        d = background(index, bg)
        (OUT / f"{bg}.json").write_text(json.dumps(d, ensure_ascii=False, separators=(",", ":")))
