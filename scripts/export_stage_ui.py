#!/usr/bin/env python3
"""School Idol Stage's screens for the browser (docs/school-idol-stage.md): the client's own scenes as data.

  uv run --group data --with TypeTreeGeneratorAPI scripts/export_stage_ui.py [live | result | menu | appeals ...]

Writes public/assets/live/idol-stage/ui/:
- <scene>.json {"nodes", "sprites", "digits", "scripts", "systems", "meshes", "pages"}
  A node is {"n": name, "p": parent's index, "off": 1 if inactive, "t": [x, y, z], "s": scale, "q": rotation, "r": [anchor min x, y,
  anchor max x, y, anchored x, y, size w, h, pivot x, y] (RectTransforms), "l": layer} and what's on it:
    "img": {"sp" sprite, "ty" 0 simple 1 sliced 2 tiled 3 filled, "c" colour, "fm" fill method, "fo" origin, "fa" amount, "cw", "pa" keep
            aspect, "nc" no center, "ppu" multiplier, "mat"}, "round": corner radii (ProceduralImage)
    "txt": TextMeshPro's values, "cv": [sorting layer, order] of a canvas that sorts itself, "sg": the same of a SortingGroup, "cg": alpha,
    "sr": {"sp", "c", "l", "o"} SpriteRenderer, "ps": index in "systems", "mask", "clip" (RectMask2D), "lay" (layout group), "fit", "le",
    "btn", "an": animator controller, "sc": its scripts' indices in "scripts"
- <scene>-<n>.webp: the pictures, packed. A sprite is {"pg", "xy": [x, y, w, h] in the page from the top left, "full": [w, h], "off":
  [x, y] of the packed part from the full picture's bottom left, "b": border [l, b, r, t], "ppu", "pv"}
"scripts" are the game's own components: {"cls", "n": node, "f": its serialized fields}, links as {"n": node} / {"sp": sprite} /
{"digits": sheet} / {"x": what it is}.
"clips": animator controller -> {clip: {"len", "loop", "ev": [[seconds, function]], "c": [[path under the animator, what, keys]]}}, what being
"a" active, "x" "y" "z" place, "sx" "sy" "sz" scale, "rx" "ry" "rz" Euler degrees, "cr" "cg" "cb" "ca" colour, "e" its picture on, "f" fill, "o" CanvasGroup
opacity; keys [seconds, value] joined by straight lines.
"""

from __future__ import annotations

import hashlib
import json
import math
import os
import sys
import zlib
from pathlib import Path

from card_details import ROOT
from export_live_effects import Prefab, mm, system
from export_stage_background import ADDITIVE, wrap
from export_stage_spine import keys
from glb_webp_textures import save_webp
from unity_assets import decode_clip
from export_stage_scene import Scene, Sheet, digit_sheet, r6

OUT = Path(os.environ["STAGE_UI_OUT"]) if "STAGE_UI_OUT" in os.environ else ROOT / "public" / "assets" / "live" / "idol-stage" / "ui"
# the live, its result, and Grade Challenge's season screen (GradeChallengeSceneView)
SCENES = {"live": "level5", "result": "level6", "gradechallenge": "level52"}
# popups over the live: prefabs in resources.assets, by the component at their root, with the list rows they make copies of
POPUPS = {"settings": ["TPopupQuestLiveSettings"], "menu": ["TPopupQuestLiveMenu", "QuestLiveDeckHeader", "QuestLiveDeckCards"],
          "appeals": ["TPopupQuestLiveExSpecialAppeal", "QuestLiveExSpecialAppealItem", "QuestLiveExSpecialAppealCardButtonItem", "QuestLiveExSpecialAppealSwitchDeckButtonItem"],
          # the result's play report: the popup, its rows (PlayReportScrollView.cellPrefab), a section's mark and a graph's line
          "report": ["TPopupPlayReport", "PlayReportScrollCell", "SectionView", "LineRenderer"],
          # the Live Grand Prix (docs/grand-prix.md): its top with the select panels, the ranking popup and its rows, the start confirm
          "grandprix": ["TPopupVirtualLoveLiveTop", "VirtualLoveLiveSelectStageCell", "VirtualLoveLiveSelectDifficultyCell"],
          "gpranking": ["TPopupVirtualLoveLiveRanking", "VirtualLoveLiveSoloRankingCell", "VirtualLoveLiveHighScoreCell", "VirtualLoveLiveRankingSelectorCell"],
          "gpconfirm": ["TPopupLiveGrandPrixStartConfirm"],
          # the stage page's setup: the game's pre-live LIVE準備 window (its stage and song, deck pages, tabs, start and settings)
          "standby": ["TPopupLiveStandby"],
          # Dream Live's member popup (its card, limit breaks and release conditions)
          "dreamdetail": ["TPopupDreamLiveDetail"]}
BLEND = "Mobile/Particles/Alpha Blended"
UNITY_UI = {"Image", "ProceduralImage", "TextMeshProUGUI", "TextMeshPro", "Mask", "RectMask2D", "HorizontalLayoutGroup", "VerticalLayoutGroup",
            "GridLayoutGroup", "ContentSizeFitter", "LayoutElement", "GraphicRaycaster", "CanvasScaler", "UniformModifier", "FreeModifier", "RawImage"}
LAYOUT = ("m_Padding", "m_ChildAlignment", "m_Spacing", "m_ChildForceExpandWidth", "m_ChildForceExpandHeight", "m_ChildControlWidth",
          "m_ChildControlHeight", "m_ChildScaleWidth", "m_ChildScaleHeight", "m_ReverseArrangement", "m_CellSize", "m_StartCorner", "m_StartAxis",
          "m_Constraint", "m_ConstraintCount")
# Unity's own meshes by their path id in "unity default resources": the quad
BUILTIN = {10210: {"position": [-0.5, -0.5, 0, 0.5, -0.5, 0, -0.5, 0.5, 0, 0.5, 0.5, 0], "uv": [0, 0, 1, 0, 0, 1, 1, 1], "index": [0, 3, 1, 3, 0, 2]}}
crc = lambda s: zlib.crc32(s.encode())
# animated float fields by their name's crc32 (Mecanim's binding attribute)
FIELDS = {crc(k): v for k, v in {"m_IsActive": "a", "m_Color.r": "cr", "m_Color.g": "cg", "m_Color.b": "cb", "m_Color.a": "ca", "m_Alpha": "o",
                                 "m_AnchoredPosition.x": "x", "m_AnchoredPosition.y": "y", "m_FillAmount": "f", "m_Enabled": "e", "m_SizeDelta.x": "w", "m_SizeDelta.y": "h"}.items()}
VECTORS = {1: ("x", "y", "z"), 3: ("sx", "sy", "sz"), 4: ("rx", "ry", "rz")}
num = lambda v: [r6(x) for x in v.values()]
keep = lambda x: x if not isinstance(x, float) or math.isfinite(x) else None


class Exporter:
    def __init__(self, level: str):
        self.s = s = Scene(level)
        self.af = s.main
        self.objects = s.main.objects
        self.tr = {p: s.tree(o) for p, o in self.objects.items() if o.type.name in ("Transform", "RectTransform")}
        self.go = {p: s.tree(o) for p, o in self.objects.items() if o.type.name == "GameObject"}
        self.sheet = Sheet()
        self.digits: dict[str, dict] = {}
        self.nodes: list[dict] = []
        self.index: dict[int, int] = {}  # GameObject path id -> node
        self.scripts: list[dict] = []
        self.systems: list[dict] = []
        self.system_key: dict[str, int] = {}
        self.textures: dict = {}
        self.clips: dict[str, dict] = {}
        self.warned: set[str] = set()

    def warn(self, text: str):
        if text not in self.warned:
            self.warned.add(text)
            print("  !", text)

    # --- pictures
    def sprite(self, o) -> str | None:
        return self.sheet.add(o)

    def digit_sheet(self, o) -> str | None:
        return digit_sheet(self.s, self.sheet, self.digits, o, self.warn)

    # --- links in script fields
    def value(self, v, af):
        if isinstance(v, dict):
            if set(v) == {"m_FileID", "m_PathID"}:
                o = self.s.deref(v, af)
                if o is None:
                    return None
                if o.type.name == "Sprite":
                    return {"sp": self.sprite(o)}
                # (a legacy Text's Font is an asset like a Material: named, not a node)
                if o.assets_file is self.af and o.type.name not in ("Material", "Texture2D", "Font"):
                    go = self.s.game_object(o)
                    return {"n": self.index[go]} if go in self.index else {"x": f"{self.s.cls(o)} off the tree"}
                c = self.s.cls(o)
                if c == "TMP_SpriteAsset":
                    return {"digits": self.digit_sheet(o)}
                try:
                    return {"x": f"{c}:{o.read().m_Name or o.path_id}"}
                except Exception:
                    return {"x": f"{c}:{o.path_id}"}
            if set(v) == {"r", "g", "b", "a"} or set(v) <= {"x", "y", "z", "w"}:
                return num(v)
            return {k: self.value(x, af) for k, x in v.items()}
        if isinstance(v, list):
            return [self.value(x, af) for x in v]
        return r6(v) if isinstance(v, float) else v

    # --- the tree
    def walk(self, tp: int, parent: int):
        t = self.tr[tp]
        go = t["m_GameObject"]["m_PathID"]
        g = self.go[go]
        i = len(self.nodes)
        self.index[go] = i
        n: dict = {"n": g["m_Name"], "p": parent}
        if not g["m_IsActive"]:
            n["off"] = 1
        if g["m_Layer"]:
            n["l"] = g["m_Layer"]
        if t["m_LocalScale"] != {"x": 1.0, "y": 1.0, "z": 1.0}:
            n["s"] = num(t["m_LocalScale"])
        q = t["m_LocalRotation"]
        if abs(abs(q["w"]) - 1) > 1e-6:
            n["q"] = num(q)
        if "m_SizeDelta" in t:
            n["r"] = [r6(v) for k in ("m_AnchorMin", "m_AnchorMax", "m_AnchoredPosition", "m_SizeDelta", "m_Pivot") for v in t[k].values()]
            if t["m_LocalPosition"]["z"]:
                n["t"] = [0, 0, r6(t["m_LocalPosition"]["z"])]
        elif any(t["m_LocalPosition"].values()):
            n["t"] = num(t["m_LocalPosition"])
        self.nodes.append(n)
        n["_go"] = go
        for c in t["m_Children"]:
            self.walk(c["m_PathID"], i)

    def components(self):
        s, af = self.s, self.af
        for i, n in enumerate(self.nodes):
            go = n.pop("_go")
            for c in self.go[go]["m_Component"]:
                o = self.objects.get(c["component"]["m_PathID"])
                if o is None:
                    continue
                k = s.cls(o)
                if k in ("Transform", "RectTransform", "CanvasRenderer", "ParticleSystem", "MeshRenderer", "GraphicRaycaster", "Camera", "AudioListener"):
                    continue
                try:
                    t = s.tree(o)
                except (EOFError, ValueError) as e:
                    if k in UNITY_UI:
                        raise
                    self.warn(f"{k} on {n['n']}: its fields don't read ({e})")
                    n.setdefault("sc", []).append(len(self.scripts))
                    self.scripts.append({"cls": k, "n": i, "f": None})
                    continue
                on = t.get("m_Enabled", 1)
                if k in ("Image", "ProceduralImage", "RawImage"):
                    mat = s.deref(t["m_Material"], af)
                    d = {"c": num(t["m_Color"])}
                    if k == "RawImage":
                        d["raw"] = 1
                    else:
                        d["sp"] = self.sprite(s.deref(t["m_Sprite"], af)) if k == "Image" else None
                        d["ty"] = t["m_Type"]
                        if t["m_Type"] == 3:
                            d |= {"fm": t["m_FillMethod"], "fo": t["m_FillOrigin"], "fa": r6(t["m_FillAmount"]), "cw": t["m_FillClockwise"]}
                        if t["m_PreserveAspect"]:
                            d["pa"] = 1
                        if not t["m_FillCenter"]:
                            d["nc"] = 1
                        if t["m_PixelsPerUnitMultiplier"] != 1:
                            d["ppu"] = r6(t["m_PixelsPerUnitMultiplier"])
                    if k == "ProceduralImage":
                        n.setdefault("round", [0, 0, 0, 0])
                        if t["borderWidth"] or t["falloffDistance"] or t["isGradationEnabled"]:
                            self.warn(f"{n['n']}: a procedural image with a border, falloff or gradation")
                    if mat is not None:
                        m = mat.read()
                        d["mat"] = [m.m_Name, m.m_Shader.read().m_ParsedForm.m_Name]
                    if not on:
                        d["off"] = 1
                    n["img"] = d
                elif k in ("UniformModifier", "FreeModifier"):
                    n["round"] = [r6(t["radius"])] * 4 if k == "UniformModifier" else num(t["radius"])
                elif k in ("TextMeshProUGUI", "TextMeshPro"):
                    font = s.deref(t["m_fontAsset"], af)
                    ft = s.tree(font)
                    face = ft["m_FaceInfo"]
                    mat = s.deref(t["m_sharedMaterial"], af)
                    mt = mat.read_typetree() if mat else None
                    n["txt"] = {
                        "s": t["m_text"], "digits": self.digit_sheet(s.deref(t["m_spriteAsset"], af)), "c": num(t["m_fontColor"]),
                        "font": ft["m_Name"], "size": r6(t["m_fontSize"]), "ha": t["m_HorizontalAlignment"], "va": t["m_VerticalAlignment"],
                        "auto": [r6(t["m_fontSizeMin"]), r6(t["m_fontSizeMax"])] if t["m_enableAutoSizing"] else None, "st": t["m_fontStyle"],
                        "cs": r6(t["m_characterSpacing"]), "ws": r6(t["m_wordSpacing"]), "ls": r6(t["m_lineSpacing"]), "wrap": t["m_enableWordWrapping"], "ov": t["m_overflowMode"],
                        "mg": num(t["m_margin"]), "tint": t["m_tintAllSprites"],
                        "face": [r6(face[k]) for k in ("m_PointSize", "m_Scale", "m_LineHeight", "m_AscentLine", "m_DescentLine", "m_CapLine", "m_Baseline")] + [r6(ft["normalSpacingOffset"])],
                        "mat": {k: r6(v) for k, v in mt["m_SavedProperties"]["m_Floats"] if k in ("_OutlineWidth", "_FaceDilate", "_OutlineSoftness", "_UnderlayDilate", "_UnderlayOffsetX", "_UnderlayOffsetY", "_UnderlaySoftness", "_GradientScale", "_ScaleRatioA", "_ScaleRatioC")} if mt else None,
                        "matc": {k: num(v) for k, v in mt["m_SavedProperties"]["m_Colors"] if k in ("_FaceColor", "_OutlineColor", "_UnderlayColor")} if mt else None,
                    }
                    if k == "TextMeshPro":  # words in the world: its own renderer sorts it, and a size is a tenth of a unit unless it's orthographic
                        mr = next(x for c in self.go[go]["m_Component"] if (x := self.objects[c["component"]["m_PathID"]]).type.name == "MeshRenderer").read_typetree()
                        n["txt"]["sort"] = [mr["m_SortingLayerID"], mr["m_SortingOrder"]]
                        if not t["m_isOrthographic"]:
                            n["txt"]["size"] = r6(n["txt"]["size"] / 10)
                            n["txt"]["auto"] = n["txt"]["auto"] and [r6(v / 10) for v in n["txt"]["auto"]]
                    if not on:
                        n["txt"]["off"] = 1
                elif k == "Canvas":
                    n["cv"] = [t["m_SortingLayerID"], t["m_SortingOrder"]] if t["m_OverrideSorting"] or t["m_RenderMode"] != 2 else [None, None]
                    n["cv"].append(t["m_RenderMode"])
                elif k == "SortingGroup":
                    n["sg"] = [t["m_SortingLayerID"], t["m_SortingOrder"]]
                elif k == "CanvasGroup":
                    n["cg"] = r6(t["m_Alpha"])
                elif k == "SpriteRenderer":
                    n["sr"] = {"sp": self.sprite(s.deref(t["m_Sprite"], af)), "c": num(t["m_Color"]), "l": t["m_SortingLayerID"], "o": t["m_SortingOrder"], "size": num(t["m_Size"]), "dm": t["m_DrawMode"]}
                    if not on:
                        n["sr"]["off"] = 1
                elif k == "Mask":
                    n["mask"] = 1 if t["m_ShowMaskGraphic"] else 2
                elif k == "RectMask2D":
                    n["clip"] = 1
                elif k in ("HorizontalLayoutGroup", "VerticalLayoutGroup", "GridLayoutGroup"):
                    n["lay"] = {"k": k[0], **{f[2:]: self.value(t[f], af) for f in LAYOUT if f in t}, **({} if on else {"off": 1})}
                elif k == "ContentSizeFitter":
                    n["fit"] = [t["m_HorizontalFit"], t["m_VerticalFit"]]
                elif k == "LayoutElement":
                    n["le"] = [r6(t[f]) for f in ("m_MinWidth", "m_MinHeight", "m_PreferredWidth", "m_PreferredHeight", "m_FlexibleWidth", "m_FlexibleHeight")]
                elif k == "Animator":
                    c = s.deref(t["m_Controller"], af)
                    n["an"] = c.read().m_Name if c else None
                    if c and on:
                        self.animations(c, i)
                elif k == "ParticleSystemRenderer":
                    n["ps"] = self.particles(go, o, t, i)
                elif o.type.name == "MonoBehaviour":
                    f = {a: self.value(v, af) for a, v in t.items() if a not in ("m_GameObject", "m_Script", "m_Name", "m_Enabled")}
                    n.setdefault("sc", []).append(len(self.scripts))
                    self.scripts.append({"cls": k, "n": i, "f": f} | ({} if on else {"off": 1}))
                else:
                    self.warn(f"{k} on {n['n']}")

    def animations(self, controller, node: int):
        t = controller.read_typetree()
        if t["m_Name"] in self.clips:
            return
        # a binding's path is the crc32 of the names under the animator
        paths = {0: ""}

        def walk(i: int, path: str):
            for k, n in enumerate(self.nodes):
                if n["p"] == i:
                    p = f"{path}/{n['n']}" if path else n["n"]
                    paths[crc(p)] = p
                    walk(k, p)

        walk(node, "")
        out = self.clips[t["m_Name"]] = {}
        for q in t["m_AnimationClips"]:
            a = self.s.deref(q, controller.assets_file).read_typetree()
            times, values, _ = decode_clip(a)
            k, curves = 0, []
            for b in a["m_ClipBindingConstant"]["genericBindings"]:
                path = paths.get(b["path"])
                if b["typeID"] == 4 and b["attribute"] == 2:
                    raise SystemExit(f"{a['m_Name']}: a quaternion curve, not handled")
                for w in VECTORS[b["attribute"]] if b["typeID"] == 4 else (FIELDS.get(b["attribute"]),):
                    if w is None or path is None:
                        self.warn(f"clip {a['m_Name']}: {b} isn't handled")
                    else:
                        curves.append([path, w, keys(times, values[k])])
                    k += 1
            out[a["m_Name"]] = {"len": r6(a["m_MuscleClip"]["m_StopTime"]), "loop": int(a["m_MuscleClip"]["m_LoopTime"]),
                                "ev": [[r6(e["time"]), e["functionName"]] for e in a["m_Events"]], "c": curves}

    def particles(self, go: int, ren, rt: dict, node: int) -> dict | None:
        """The system beside this renderer; many are the same one copied, so they're kept once."""
        if not hasattr(self, "pf"):
            class Only:
                objects = [o for o in self.objects.values() if o.type.name in ("GameObject", "Transform", "ParticleSystem", "ParticleSystemRenderer")]
            # RectTransforms are transforms too
            self.pf = Prefab(Only)
            self.pf.tr = self.tr
            self.pf.go_tr = {t["m_GameObject"]["m_PathID"]: p for p, t in self.tr.items()}
        ps = self.pf.components(go).get("ParticleSystem")
        if ps is None:
            return None
        d = self.s.tree(ps)
        out = {"o": [rt["m_SortingLayerID"], rt["m_SortingOrder"], r6(rt["m_SortingFudge"])]}
        if not rt["m_Enabled"]:
            return {**out, "off": 1, "len": r6(d["lengthInSec"])}  # the code still asks how long it plays
        mats = [m for m in ren.read().m_Materials if m.m_PathID]
        if not mats:
            return {**out, "off": 1}
        mo = mats[0].deref()
        m, mt = mo.read(), mo.read_typetree()
        shader = m.m_Shader.read().m_ParsedForm.m_Name
        if shader not in (ADDITIVE, BLEND):
            self.warn(f"particles {self.nodes[node]['n']}: shader {shader}")
        tex = next((e.m_Texture for k, e in m.m_SavedProperties.m_TexEnvs if k == "_MainTex" and e.m_Texture.m_PathID), None)
        st = next(([r6(e["m_Scale"]["x"]), r6(e["m_Scale"]["y"]), r6(e["m_Offset"]["x"]), r6(e["m_Offset"]["y"])] for k, e in mt["m_SavedProperties"]["m_TexEnvs"] if k == "_MainTex"), [1, 1, 0, 0])
        name = None
        if tex is not None:
            t = tex.read()
            name = t.m_Name
            self.textures[name] = t
        if rt["m_RenderMode"] == 4:
            mesh = rt["m_Mesh"]
            builtin = mesh["m_FileID"] and self.af.externals[mesh["m_FileID"] - 1].path.endswith("unity default resources")
            if builtin:
                if mesh["m_PathID"] not in BUILTIN:
                    raise SystemExit(f"particles {self.nodes[node]['n']}: Unity's own mesh {mesh['m_PathID']} isn't here")
                self.meshes[f"builtin{mesh['m_PathID']}"] = BUILTIN[mesh["m_PathID"]]
            elif mesh["m_PathID"] and not self.s.deref(mesh, self.af).read_typetree()["m_IsReadable"]:
                return {**out, "off": 1}  # Unity can't draw it (export_stage_background.py)
        try:
            sy = system(self.pf, self.pf.go_tr[go], ps, ren, [[0.0, None]], {}, self.meshes, self.pf.by_pid)
        except Exception as e:  # noqa: BLE001 - say which one
            self.warn(f"particles {self.nodes[node]['n']}: {e!r}")
            return {**out, "off": 1}
        ini = d["InitialModule"]
        if ini["rotation3D"]:
            sy["rotationX"], sy["rotationY"] = mm(ini["startRotationX"]), mm(ini["startRotationY"])
        if rt["m_MinParticleSize"]:
            sy["renderer"]["minSize"] = r6(rt["m_MinParticleSize"])
        sy["material"] = {"name": m.m_Name, "shader": shader, "tex": name, "st": st, "emissionTex": None, "base": [1, 1, 1, 1], "emission": None,
                          "src": 5, "dst": 1 if shader == ADDITIVE else 10, "cutoff": None, "cull": 0, **(wrap(t, st) if name else {})}
        if rt["m_RenderMode"] == 4 and builtin:
            sy["renderer"]["mesh"] = f"builtin{mesh['m_PathID']}"
        # placed by its node, not by where the scene has it now
        local = [r6(v) for v in self.tr[self.pf.go_tr[go]]["m_LocalScale"].values()]
        for k in ("path", "pos", "rot", "scale", "windows"):
            sy.pop(k)
        sy["awake"] = int(d["playOnAwake"])
        sy["speedup"] = r6(d["simulationSpeed"])
        sy["unported"] = [u for u in sy.get("unported", []) if u != "opaque surface" and not (u.startswith("renderer min") and not rt["m_CameraVelocityScale"])]
        for u in sy["unported"]:
            self.warn(f"particles {self.nodes[node]['n']}: {u}")
        if not sy["unported"]:
            sy.pop("unported")
        key = hashlib.sha1(json.dumps(sy, sort_keys=True).encode()).hexdigest()
        if key not in self.system_key:
            self.system_key[key] = len(self.systems)
            self.systems.append(sy)
        del local
        return {**out, "i": self.system_key[key]}

    def run(self, name: str):
        self.meshes: dict = {}
        roots = [p for p, t in self.tr.items() if not t["m_Father"]["m_PathID"]]
        if name in POPUPS:  # only the prefabs with those components, wherever in them they are
            top = {t["m_GameObject"]["m_PathID"]: p for p, t in self.tr.items()}
            want = []
            for k in POPUPS[name]:
                for o in self.objects.values():
                    if o.type.name == "MonoBehaviour" and self.s.cls(o) == k:
                        p = top[self.s.game_object(o)]
                        while self.tr[p]["m_Father"]["m_PathID"]:
                            p = self.tr[p]["m_Father"]["m_PathID"]
                        if p not in want:
                            want.append(p)
            roots = want
        order = {p: t["m_RootOrder"] for p, t in self.tr.items() if "m_RootOrder" in t}
        for r in sorted(roots, key=lambda p: order.get(p, 0)):
            self.walk(r, -1)
        self.components()
        if name == "live":  # what a card's gauge is drawn with, picked by name (CardGaugeSprites 0x4A66C6C)
            for f in self.s.files.values():
                for o in getattr(f, "objects", {}).values():
                    if o.type.name == "Sprite" and o.peek_name().startswith("card_count_gauge_"):
                        self.sheet.add(o)
        OUT.mkdir(parents=True, exist_ok=True)
        pages = self.sheet.pack(OUT, name)
        for k, t in self.textures.items():
            save_webp(t.image, OUT / f"{k}.webp")
        d = {"nodes": self.nodes, "sprites": self.sheet.sprites, "digits": self.digits, "scripts": self.scripts, "systems": self.systems, "meshes": self.meshes, "pages": pages, "clips": self.clips}
        path = OUT / f"{name}.json"
        path.write_text(json.dumps(d, ensure_ascii=False, separators=(",", ":"), allow_nan=False))
        print(f"{name}: {len(self.nodes)} nodes, {len(self.sheet.sprites)} sprites on {len(pages)} pages, {len(self.digits)} digit sheets, {len(self.scripts)} scripts, "
              f"{len(self.systems)} particle systems, {len(self.textures)} particle textures, {path.stat().st_size // 1024} KB")


if __name__ == "__main__":
    for name in sys.argv[1:] or [*SCENES, *POPUPS]:
        Exporter(SCENES.get(name, "resources.assets")).run(name)
