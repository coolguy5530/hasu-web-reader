#!/usr/bin/env python3
"""School Idol Stage's cut-ins for the browser (docs/school-idol-stage.md): what plays when a card's skill or a special appeal is used, and
while a section's own rule is on, and what some skills hang on a gauge or a waiting card.

  uv run --group data scripts/export_stage_effects.py [skill_effect_<look>_<n> | special_appeal_effect_<look> | section_effect_<action> | section_effect_fever | skill_ui_effect_<action>[_<n>] ...]

By default every one the cards in public/data/idol-stage/cards.json can play (run build_stage_data.py first). Each is a prefab whose
timeline starts others inside it. This lays them all out on one clock:

public/assets/live/idol-stage/fx/<name>.json is a screen like export_stage_ui.py's ("nodes", "sprites", "systems", "meshes", "pages"; empty
"scripts", "digits", "clips"), whose particle systems can have "subs", the nodes whose systems each particle carries (those have "sub": 1), and whose nodes can also have "sm": a sprite mask {"sp", "cut"}, "mi": 1 drawn only inside masks, "sp3": a
Spine model {"k": <chara>_<id>, "skin", "o": [sorting layer, order], "still": the animation it has on its own}, with "time":
- "len": seconds
- "on": [[node, [[t, 0 or 1], ...]]]: switched on and off, on top of the node's own "off"
- "move": [[node, what, [[t, value], ...]]]: what as in export_stage_ui.py's clips, plus "sp" (value: a sprite's name), "cut" (a mask's
  cutoff), "psa" and "psr" (a particle system's start colour's alpha and start rotation); straight lines between keys, two at one time jump
- "ps": [[node, start, end]]: particle systems a timeline plays itself (they start there, and stand still after)
- "spine": [{"n": node or null (the card's own dancer), "track", "clips": as in dance/<song>.json}]
A section's effect (SectionEffect 0x435A12C) has "kids", the nodes one of which plays by index, or a child with a timeline ("time" is its).
Pictures go to fx/i/<hash>.webp, each once: lossless, or at quality 90 when they're bigger than 512 x 512.
"""

from __future__ import annotations

import hashlib
import json
import math
import sys
import zlib
from concurrent.futures import ProcessPoolExecutor

import numpy as np

from build_live_index import DATA
from build_stage_data import OUT as DATA_OUT
from card_details import ROOT
from export_live_effects import Prefab, material_props, mm, mmc, r6, system
from export_stage_background import ADDITIVE, QUAD, QUAD_ID, URP_UNLIT, wrap
from export_stage_spine import keys
from glb_webp_textures import save_webp
from unity_assets import BundleIndex, _streamed_keys, decode_clip

OUT = ROOT / "public" / "assets" / "live" / "idol-stage" / "fx"
INDEX = BundleIndex(DATA / ".inspect-tmp" / "ios_index.jsonl")
UI_LAYERS = {5, 7, 8}  # what UiCamera draws; a special appeal switches the live's own camera off
BLEND, MULTIPLY, STANDARD = "Mobile/Particles/Alpha Blended", "Mobile/Particles/Multiply", "Particles/Standard Unlit"
crc = lambda s: zlib.crc32(s.encode())
FIELDS = {(212, crc("m_Color.r")): "cr", (212, crc("m_Color.g")): "cg", (212, crc("m_Color.b")): "cb", (212, crc("m_Color.a")): "ca",
          (212, crc("m_Size.x")): "w", (212, crc("m_Size.y")): "h", (212, 0): "sp", (331, crc("m_MaskAlphaCutoff")): "cut",
          (198, crc("InitialModule.startColor.maxColor.a")): "psa", (198, crc("InitialModule.startRotation.scalar")): "psr"}
VECTORS = {1: ("x", "y", "z"), 3: ("sx", "sy", "sz"), 4: ("rx", "ry", "rz")}
num = lambda v: [r6(x) for x in v.values()]


def sample(clip: dict) -> tuple[np.ndarray, np.ndarray]:
    """decode_clip's values at 60 a second, with the discrete curves (sprites) it leaves out in their place, after the streamed ones."""
    times, values, _ = decode_clip(clip, 60)
    m = clip["m_MuscleClip"]["m_Clip"]
    s = m.get("data", m)["m_StreamedClip"]
    n = s.get("discreteCurveCount", 0)
    if not n:
        return times, values
    found = _streamed_keys(s["data"])
    rows = []
    for i in range(s["curveCount"], s["curveCount"] + n):
        t, c = found[i]
        rows.append(c[np.clip(np.searchsorted(t, times + 1e-4, side="right") - 1, 0, len(t) - 1), 3])
    return times, np.concatenate([values[: s["curveCount"]], np.array(rows), values[s["curveCount"] :]])


def turned(turn: dict) -> np.ndarray:
    """Quaternion.Euler as a matrix (z, then x, then y)."""
    x, y, z = (math.radians(turn[k]) for k in "xyz")
    rx = np.array([[1, 0, 0], [0, math.cos(x), -math.sin(x)], [0, math.sin(x), math.cos(x)]])
    ry = np.array([[math.cos(y), 0, math.sin(y)], [0, 1, 0], [-math.sin(y), 0, math.cos(y)]])
    rz = np.array([[math.cos(z), -math.sin(z), 0], [math.sin(z), math.cos(z), 0], [0, 0, 1]])
    return ry @ rx @ rz


class Clock:
    """A timeline inside others: its own seconds `n0`..`n1` are the whole effect's from `t0` on, at `rate`."""

    def __init__(self, t0: float, n0: float, n1: float, rate: float, early: bool = False):
        self.t0, self.n0, self.n1, self.rate = t0, n0, n1, rate
        self.early = early  # it's over before the clip that plays it is: what it leaves behind shows

    def at(self, n: float) -> float:
        return self.t0 + (min(max(n, self.n0), self.n1) - self.n0) / self.rate

    def inside(self, a: float, b: float) -> bool:
        return b > self.n0 + 1e-6 and a < self.n1 - 1e-6


class Effect:
    def __init__(self, name: str):
        self.name = name
        self.special = name.startswith("special")
        self.section = name.startswith("section")
        self.on_gauge = name.startswith("skill_ui")
        env, start = INDEX.load_closure(name)
        self.by = {(o.assets_file.name.lower(), o.path_id): o for o in env.objects}
        self.files = {o.assets_file.name.lower(): o.assets_file for o in env.objects}
        self._tree: dict = {}
        self.nodes: list[dict] = []
        self.sprites: dict[str, dict] = {}
        self.pages: list[list] = []
        self.page_of: dict[str, int] = {}
        self.sprite_of: dict = {}
        self.systems: list[dict] = []
        self.system_key: dict[str, int] = {}
        self.meshes: dict = {}
        self.on: dict[int, list] = {}
        self.moves: dict[tuple[int, str], list] = {}
        self.ps: list[list] = []
        self.spine: list[dict] = []
        self.notes: set[str] = set()
        self.prefabs: dict = {}
        self.root = next(k for k, o in self.by.items() if o.assets_file.parent.name == start and o.type.name == "GameObject" and not self.tree(self.transform(k))["m_Father"]["m_PathID"])

    # --- the files
    def tree(self, k) -> dict:
        if k not in self._tree:
            self._tree[k] = self.by[k].read_typetree()
        return self._tree[k]

    def ref(self, f: str, p: dict):
        if not p or not p["m_PathID"]:
            return None
        k = (f, p["m_PathID"]) if not p["m_FileID"] else (self.files[f].externals[p["m_FileID"] - 1].path.split("/")[-1].lower(), p["m_PathID"])
        return k if k in self.by else None

    def cls(self, k) -> str:
        o = self.by[k]
        if o.type.name != "MonoBehaviour":
            return o.type.name
        s = self.ref(k[0], self.tree(k)["m_Script"])
        return self.tree(s)["m_ClassName"] if s else "?"

    def components(self, go) -> list:
        return [k for c in self.tree(go)["m_Component"] if (k := self.ref(go[0], c["component"]))]

    def transform(self, go):
        return next(k for k in self.components(go) if self.by[k].type.name in ("Transform", "RectTransform"))

    def note(self, text: str):
        self.notes.add(text)

    # --- pictures
    def picture(self, image) -> int:
        """A picture's page, written once whichever effect it's from."""
        image = image.convert("RGBA")
        h = hashlib.sha1(image.tobytes() + str(image.size).encode()).hexdigest()[:16]
        if h not in self.page_of:
            path = OUT / "i" / f"{h}.webp"
            if not path.exists():
                if image.width * image.height > 512 * 512:  # illustrations: lossless they'd be half a megabyte each
                    image.save(path, quality=90, alpha_quality=100, method=4)
                else:
                    save_webp(image, path)
            self.page_of[h] = len(self.pages)
            self.pages.append([f"i/{h}", image.width, image.height])
        return self.page_of[h]

    def sprite(self, k) -> str | None:
        if k is None:
            return None
        if k not in self.sprite_of:
            sp = self.by[k].read()
            name = sp.m_Name
            while name in self.sprites:
                name += "+"
            image = sp.image
            at, rect, b = sp.m_RD.textureRectOffset, sp.m_Rect, sp.m_Border
            self.sprites[name] = {"pg": self.picture(image), "xy": [0, 0, image.width, image.height], "full": [r6(rect.width), r6(rect.height)], "off": [r6(at.x), r6(at.y)],
                                  "b": [r6(v) for v in (b.x, b.y, b.z, b.w)], "ppu": r6(sp.m_PixelsToUnits), "pv": [r6(sp.m_Pivot.x), r6(sp.m_Pivot.y)]}
            self.sprite_of[k] = name
        return self.sprite_of[k]

    # --- a prefab's tree
    def walk(self, go, parent: int, index: dict) -> int:
        g = self.tree(go)
        tk = self.transform(go)
        t = self.tree(tk)
        i = len(self.nodes)
        index[go] = i
        n: dict = {"n": g["m_Name"], "p": parent, "l": g["m_Layer"]}
        if not g["m_IsActive"]:
            n["off"] = 1
        if set(t["m_LocalScale"].values()) != {1.0}:
            n["s"] = num(t["m_LocalScale"])
        q = t["m_LocalRotation"]
        if abs(abs(q["w"]) - 1) > 1e-6:
            n["q"] = num(q)
        at = t["m_LocalPosition"]
        if "m_AnchoredPosition" in t:  # the parent's middle is all it's anchored to in every one of these
            if {*t["m_AnchorMin"].values(), *t["m_AnchorMax"].values()} != {0.5}:
                self.note("a RectTransform anchored elsewhere")
            at = {**t["m_AnchoredPosition"], "z": at["z"]}
        if any(at.values()):
            n["t"] = num(at)
        self.nodes.append(n)
        drawn = not self.special or g["m_Layer"] in UI_LAYERS
        for k in self.components(go):
            c = self.cls(k)
            if c in ("Transform", "RectTransform", "ParticleSystem", "MeshFilter", "Animator", "PlayableDirector", "CriAtomSource", "SpriteRendererReferences"):
                continue
            d = self.tree(k)
            if c == "SortingGroup":
                n["sg"] = [d["m_SortingLayerID"], d["m_SortingOrder"]]
            elif not d["m_Enabled"] or not drawn:
                continue
            elif c == "SpriteRenderer":
                n["sr"] = {"sp": self.sprite(self.ref(k[0], d["m_Sprite"])), "c": num(d["m_Color"]), "l": d["m_SortingLayerID"], "o": d["m_SortingOrder"], "size": num(d["m_Size"]), "dm": d["m_DrawMode"]}
                if d["m_FlipX"] or d["m_FlipY"]:
                    n["sr"]["flip"] = [int(d["m_FlipX"]), int(d["m_FlipY"])]
                if d["m_DrawMode"] == 2 and d["m_SpriteTileMode"]:
                    self.note("a sprite tiled adaptively")
                if d["m_MaskInteraction"]:
                    n["mi"] = d["m_MaskInteraction"]
            elif c == "SpriteMask":
                if d["m_IsCustomRangeActive"]:
                    n["smr"] = [d["m_BackSortingLayerID"], d["m_BackSortingOrder"], d["m_FrontSortingLayerID"], d["m_FrontSortingOrder"]]
                n["sm"] = {"sp": self.sprite(self.ref(k[0], d["m_Sprite"])), "cut": r6(d["m_MaskAlphaCutoff"])}
            elif c == "ParticleSystemRenderer":
                p = self.particles(go, k, d)
                if p:
                    n["ps"] = p
                    if d["m_MaskInteraction"]:
                        n["mi"] = d["m_MaskInteraction"]
            elif c == "SkeletonAnimation":
                mr = next(self.tree(x) for x in self.components(go) if self.cls(x) == "MeshRenderer")
                if not mr["m_Enabled"]:
                    continue
                data = self.ref(k[0], d["skeletonDataAsset"])
                if data is None:
                    self.note(f"{n['n']}: its Spine model isn't in the dump")
                    continue
                rec = INDEX.by_cab.get(data[0].split(".")[0]) or next(v for c2, v in INDEX.by_cab.items() if c2.lower() == data[0].split(".")[0])
                key = next(c2.removeprefix("ingame_chara_sd_spine_") for c2 in rec["containers"] if c2.startswith("ingame_chara_sd_spine_"))
                n["sp3"] = {"k": key, "skin": d["initialSkinName"] or "default", "o": [mr["m_SortingLayerID"], mr["m_SortingOrder"]]}
                if d["_animationName"]:
                    n["sp3"]["still"] = [d["_animationName"], int(d["loop"])]
                if d["initialFlipX"] or d["initialFlipY"] or d["timeScale"] != 1 or d["maskInteraction"]:
                    self.note(f"{n['n']}: a Spine model flipped, slowed or masked")
            elif c != "MeshRenderer":
                self.note(f"a {c}")
        for c in t["m_Children"]:
            ck = self.ref(tk[0], c)
            self.walk(self.ref(ck[0], self.tree(ck)["m_GameObject"]), i, index)
        for k in range(i, len(self.nodes)):
            p = self.nodes[k].get("ps")
            if p and p.get("subs") and isinstance(p["subs"][0], tuple) and all(s in index for s in p["subs"]):
                p["subs"] = [index[s] for s in p["subs"]]
                for s in p["subs"]:
                    if "ps" in self.nodes[s]:
                        self.nodes[s]["ps"]["sub"] = 1
        return i

    def particles(self, go, rk, rt: dict) -> dict | None:
        ren = self.by[rk]
        f = go[0]
        if f not in self.prefabs:
            class Only:
                objects = [o for k, o in self.by.items() if k[0] == f and o.type.name in ("GameObject", "Transform", "ParticleSystem", "ParticleSystemRenderer")]
            pf = self.prefabs[f] = Prefab(Only)
            for k, o in self.by.items():  # RectTransforms are transforms too
                if k[0] == f and o.type.name == "RectTransform":
                    pf.tr[k[1]] = self.tree(k)
                    pf.go_tr[self.tree(k)["m_GameObject"]["m_PathID"]] = k[1]
        pf = self.prefabs[f]
        ps = pf.components(go[1]).get("ParticleSystem")
        mats = [self.ref(f, m) for m in rt["m_Materials"]]
        d = ps.read_typetree() if ps else None
        if d is None or not mats or mats[0] is None and not (d["TrailModule"]["enabled"] and len(mats) > 1 and mats[1]):
            return None
        extra: list[str] = []
        paint = self.paint(mats[0], extra) if mats[0] and rt["m_RenderMode"] != 5 else None
        by_pid = dict(pf.by_pid)
        mesh, name = self.ref(f, rt["m_Mesh"]), None
        if rt["m_RenderMode"] == 4:
            if mesh is None and rt["m_Mesh"]["m_PathID"] == QUAD_ID and rt["m_Mesh"]["m_FileID"]:
                name = "quad"
                self.meshes[name] = QUAD
            elif mesh is None:
                if rt["m_Mesh"]["m_PathID"]:
                    self.note(f"particles with a mesh from elsewhere ({rt['m_Mesh']})")
                return None
            elif not self.tree(mesh)["m_IsReadable"]:
                return None  # Unity can't draw it (export_stage_background.py)
            else:
                by_pid[mesh[1]] = self.by[mesh]
        s = system(pf, pf.go_tr[go[1]], ps, ren, [], {}, self.meshes, by_pid)
        if (h := s["shape"]):
            h["how"] = {"arc": h.pop("arcMode"), "radius": h.pop("radiusMode"), "random": h.pop("randomDir"), "out": h.pop("spherize"), "off": h.pop("randomPos")}
            h.pop("boxThickness")
            if h.pop("align"):
                extra.append("particles turned to their direction")
            if h["type"] not in (0, 1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12, 15, 16, 17, 18):
                extra.append(f"emission shape {h['type']}")
        if isinstance(s["life"], dict) and s["life"]["k"] == math.inf:
            s["life"]["k"] = 1e9  # one that never dies
        ini = d["InitialModule"]
        if ini["rotation3D"]:
            s["rotationX"], s["rotationY"] = mm(ini["startRotationX"]), mm(ini["startRotationY"])
        if name:
            s["renderer"]["mesh"] = name
        if rt["m_MinParticleSize"]:
            s["renderer"]["minSize"] = r6(rt["m_MinParticleSize"])
        pivot, flip = num(rt["m_Pivot"]), num(rt["m_Flip"])
        if any(pivot) or any(flip):
            if rt["m_RenderMode"] == 4 and not set(flip) - {0.0, 1.0}:
                m = self.meshes[s["renderer"]["mesh"]]
                named = f"{s['renderer']['mesh']} {pivot} {flip}"
                self.meshes[named] = {**m, "position": [r6((v + pivot[k % 3]) * (-1 if flip[k % 3] else 1)) for k, v in enumerate(m["position"])]}
                s["renderer"]["mesh"] = named
            else:  # a billboard's is measured in its own size; Flip is each one's chance to be mirrored
                s["renderer"] |= {"pivot": pivot, "flip": flip}
        s["material"] = paint or {**self.NONE}
        t = d["TrailModule"]
        if t["enabled"]:
            mt = mats[1] if len(mats) > 1 and mats[1] else mats[0]
            if t["mode"] or t["worldSpace"] or t["textureMode"] or not t["dieWithParticles"] or t["ratio"] != 1:
                extra.append("a trail of another kind")
            if mt:
                s["trail"] = {"life": mm(t["lifetime"]), "min": r6(t["minVertexDistance"]), "sizeWidth": int(t["sizeAffectsWidth"]), "sizeLife": int(t["sizeAffectsLifetime"]),
                              "inherit": int(t["inheritParticleColor"]), "overLife": mmc(t["colorOverLifetime"]), "over": mmc(t["colorOverTrail"]), "width": mm(t["widthOverTrail"]),
                              "material": self.paint(mt, extra)}
        if rt["m_RenderMode"] == 5:
            s["renderer"]["mode"] = 5
            if "trail" not in s:
                return None
        far = mm(d["EmissionModule"]["rateOverDistance"])
        if not (isinstance(far, dict) and far["s"] == 0 and far["k"] == 0) and far != 0:
            s["emission"]["far"] = far
        for k in ("path", "pos", "rot", "scale", "windows"):
            s.pop(k)
        s["awake"], s["speedup"] = int(d["playOnAwake"]), r6(d["simulationSpeed"])
        extra += [u for u in s.pop("unported", []) if u not in ("opaque surface", "renderer pivot / flip", "SubModule", "TrailModule") and not (u.startswith("renderer min") and not rt["m_CameraVelocityScale"])
                  and not u.startswith(("_ColorMode", "_ALPHA"))]
        for u in extra:
            self.note(f"particles: {u}")
        key = hashlib.sha1(json.dumps(s, sort_keys=True).encode()).hexdigest()
        if key not in self.system_key:
            self.system_key[key] = len(self.systems)
            self.systems.append(s)
        out = {"o": [rt["m_SortingLayerID"], rt["m_SortingOrder"], r6(rt["m_SortingFudge"])], "i": self.system_key[key]}
        if d["SubModule"]["enabled"]:  # systems a particle carries with it: linked to their nodes in run()
            subs = []
            for u in d["SubModule"]["subEmitters"]:
                if (sk := self.ref(f, u["emitter"])) is None:
                    continue
                if u["type"] or u["properties"] or u["emitProbability"] != 1:
                    self.note("a sub-emitter of another kind")
                subs.append((sk[0], self.tree(sk)["m_GameObject"]["m_PathID"]))
            if subs:
                out["subs"] = subs
        return out

    NONE = {"name": "", "shader": "", "tex": None, "st": [1, 1, 0, 0], "emissionTex": None, "base": [1, 1, 1, 1], "emission": None, "src": 5, "dst": 10, "cutoff": None, "cull": 0}

    def paint(self, mk, extra: list[str]) -> dict:
        """A particle material as particles.ts has them."""
        m = self.by[mk].read()
        mt = self.tree(mk)
        shader = m.m_Shader.read().m_ParsedForm.m_Name
        saved = mt["m_SavedProperties"]
        fl, colors = dict(saved["m_Floats"]), {k: num(v) for k, v in saved["m_Colors"]}
        tint = [1, 1, 1, 1]
        if shader == ADDITIVE:
            src, dst = 5, 1
        elif shader == BLEND:
            src, dst = 5, 10
        elif shader == MULTIPLY:
            src, dst = 0, 3
        elif shader in (URP_UNLIT, STANDARD):
            src, dst = fl["_SrcBlend"], fl["_DstBlend"]
            tint = colors["_BaseColor" if shader == URP_UNLIT else "_Color"]
            on = [w for w in (mt.get("m_ValidKeywords") or []) if w not in ("_SURFACE_TYPE_TRANSPARENT", "_ALPHABLEND_ON", "_COLORCOLOR_ON")]
            if on or fl.get("_ColorMode", 0) or (src, dst) not in ((5, 10), (5, 1), (1, 0), (1, 1), (1, 10)):
                extra.append(f"{shader} {on} colour mode {fl.get('_ColorMode')} blend {src} {dst}")
        else:
            src, dst = 5, 10
            extra.append(f"shader {shader}")
        slot = "_BaseMap" if shader == URP_UNLIT else "_MainTex"
        tex, st, edge = None, [1, 1, 0, 0], {}
        for k, e in saved["m_TexEnvs"]:
            if k == slot and (tk := self.ref(mk[0], e["m_Texture"])) is not None:
                tex = self.pages[self.picture(self.by[tk].read().image)][0]
                st = [r6(e["m_Scale"]["x"]), r6(e["m_Scale"]["y"]), r6(e["m_Offset"]["x"]), r6(e["m_Offset"]["y"])]
                edge = wrap(self.by[tk].read(), st)
        return {**self.NONE, **edge, "name": mt["m_Name"], "shader": shader, "tex": tex, "st": st, "base": tint, "src": src, "dst": dst}

    # --- timelines
    def switch(self, node: int, clock: Clock, spans: list[tuple[float, float]], after: int = 3):
        """On in `spans` (the timeline's seconds) and off in the rest of it. `after`: what a timeline that ends leaves
        (PostPlaybackState: 0 on, 1 off, 2 as it was, 3 as it is)."""
        steps = [[clock.at(clock.n0), 0]]
        for s, e in sorted(spans):
            if clock.inside(s, e):
                steps += [[clock.at(s), 1], [clock.at(e), 0]]
        if clock.early:
            on = any(s < clock.n1 - 1e-4 <= e for s, e in spans)
            left = [1, 0, 0 if self.nodes[node].get("off") else 1, int(on)][after]
            if steps[-1][0] >= clock.at(clock.n1) - 1e-6:
                steps.pop()
            if left != steps[-1][1]:
                steps.append([clock.at(clock.n1), left])
        old = self.on.get(node)
        if old:
            # switched by more than one track: each sets it as it changes, so they add up unless they disagree
            self.note("two tracks switch one thing")
            steps = sorted([*old, *steps], key=lambda x: x[0])
        self.on[node] = [[round(t, 4), v] for t, v in steps]

    def particles_under(self, node: int) -> list[int]:
        kids = [i for i, n in enumerate(self.nodes) if n["p"] == node]
        return ([node] if "ps" in self.nodes[node] and "sub" not in self.nodes[node]["ps"] else []) + [x for k in kids for x in self.particles_under(k)]

    def timeline(self, dk, index: dict, clock_of) -> float:
        """A PlayableDirector's timeline; `clock_of(duration)` places it. Returns its length."""
        d = self.tree(dk)
        asset = self.ref(dk[0], d["m_PlayableAsset"])
        if asset is None:
            return 0.0
        a = self.tree(asset)
        refs = {(r[0] if isinstance(r, (list, tuple)) else r["first"]): (r[1] if isinstance(r, (list, tuple)) else r["second"]) for r in d["m_ExposedReferences"]["m_References"]}
        binds: dict = {}
        for b in d["m_SceneBindings"]:
            k = self.ref(dk[0], b["key"])
            binds[k] = self.ref(dk[0], b["value"])
        tracks: list = []

        def add(tk, muted: bool):
            t = self.tree(tk)
            muted = muted or bool(t.get("m_Muted"))
            if not muted:
                tracks.append(tk)
            for c in t.get("m_Children", []):
                if (ck := self.ref(tk[0], c)) is not None:
                    add(ck, muted)

        for c in a["m_Tracks"]:
            if (tk := self.ref(asset[0], c)) is not None:
                add(tk, False)
        # TimelineAsset.duration: to the end of the last clip (or of an infinite one with no other), unless it's set
        end = 0.0
        for tk in tracks:
            t = self.tree(tk)
            for c in t["m_Clips"]:
                end = max(end, c["m_Start"] + c["m_Duration"])
            inf = self.ref(tk[0], t.get("m_InfiniteClip"))
            if inf and not t["m_Clips"]:
                end = max(end, self.tree(inf)["m_MuscleClip"]["m_StopTime"])
        if a["m_DurationMode"] == 1:
            end = a["m_FixedDuration"]
        clock = clock_of(end)
        for tk in tracks:
            self.track(tk, dk, refs, binds.get(tk), index, clock)
        return end

    def track(self, tk, dk, refs: dict, bound, index: dict, clock: Clock):
        t, kind = self.tree(tk), self.cls(tk)
        clips = sorted(t["m_Clips"], key=lambda c: c["m_Start"])
        go_of = lambda k: index.get(k if self.by[k].type.name == "GameObject" else (k[0], self.tree(k)["m_GameObject"]["m_PathID"])) if k else None
        if kind == "ActivationTrack":
            node = go_of(bound)
            if node is not None:
                self.switch(node, clock, [(c["m_Start"], c["m_Start"] + c["m_Duration"]) for c in clips], t["m_PostPlaybackState"])
        elif kind == "ControlTrack":
            for c in clips:
                self.control(c, tk, dk, refs, index, clock)
        elif kind == "AnimationTrack":
            node = go_of(bound)
            if node is not None:
                self.animation(tk, t, clips, node, clock)
        elif kind == "SpineAnimationStateTrack":
            node = go_of(bound)
            if bound is None and self.special:
                return  # nobody dances it
            self.spine.append({"n": node, "track": t["trackIndex"], "clips": self.dances(clips, tk, clock)})
        elif kind not in ("CriAtomTrack", "GroupTrack", "MarkerTrack"):
            self.note(f"a {kind}")

    def control(self, c: dict, tk, dk, refs: dict, index: dict, clock: Clock):
        ak = self.ref(tk[0], c["m_Asset"])
        v = self.tree(ak)
        s, e = c["m_Start"], c["m_Start"] + c["m_Duration"]
        if not clock.inside(s, e):
            return
        prefab = self.ref(ak[0], v["prefabGameObject"])
        src = refs.get(v["sourceGameObject"]["exposedName"])
        src = self.ref(dk[0], src) if src else None
        node = index.get(src) if src else None
        if prefab:
            # PrefabControlPlayable: a copy under the source, there while the clip plays
            inner: dict = {}
            node = self.walk(prefab, node if node is not None else 0, inner)
            self.nodes[node]["off"] = 1
            index = inner
            src = prefab
        elif v["prefabGameObject"]["m_PathID"]:
            return self.note("a prefab that isn't in the dump")
        if node is None:
            return
        if prefab or v["active"]:
            self.switch(node, clock, [(s, e)])  # (one that's over by then stays off, one still playing stays on: Unity, 2026-12-24)
        if v["searchHierarchy"]:
            self.note("a control track that searches the hierarchy")
        comps = self.components(src)
        if v["updateParticle"] and any(self.cls(k) == "ParticleSystem" for k in comps):
            if c["m_ClipIn"] or c["m_TimeScale"] != 1:
                self.note("particles played at another speed or from the middle")
            for n in self.particles_under(node):
                self.ps.append([n, round(clock.at(s), 4), round(clock.at(e), 4)])
        inside = [k for k in comps if self.cls(k) == "PlayableDirector"]
        if v["updateDirector"]:
            for k in inside:
                a, b = max(s, clock.n0), min(e, clock.n1)
                n0 = c["m_ClipIn"] + (a - s) * c["m_TimeScale"]
                rate = c["m_TimeScale"] * clock.rate
                n1 = n0 + (b - a) * c["m_TimeScale"]
                self.timeline(k, index, lambda end, n0=n0, a=a, n1=n1, rate=rate: Clock(clock.at(a), n0, max(n0, min(end, n1)), rate, end < n1 - 1e-3))

    def animation(self, tk, t: dict, clips: list, node: int, clock: Clock):
        """Its clips' curves, each held until the next (their extrapolation). A recorded track is one long clip."""
        paths = {0: node}

        def under(i: int, path: str):
            for k, n in enumerate(self.nodes):
                if n["p"] == i:
                    p = f"{path}/{n['n']}" if path else n["n"]
                    paths.setdefault(crc(p), k)
                    under(k, p)

        under(node, "")
        parts = []
        if clips:
            for c in clips:
                v = self.tree(self.ref(tk[0], c["m_Asset"]))
                k = self.ref(tk[0], v["m_Clip"])
                if k is None:
                    self.note("an animation that isn't in the dump")
                    continue
                parts.append((k, c["m_Start"], c["m_Duration"], c["m_ClipIn"], c["m_TimeScale"], v["m_Position"], v["m_EulerAngles"], bool(v["m_Loop"])))
        elif (k := self.ref(tk[0], t["m_InfiniteClip"])) is not None:
            parts.append((k, 0.0, math.inf, 0.0, 1.0, t["m_InfiniteClipOffsetPosition"], t["m_InfiniteClipOffsetEulerAngles"], False))
        curves: dict[tuple[int, str], list] = {}
        for j, (k, start, length, clip_in, speed, off, turn, loops) in enumerate(parts):
            a = self.tree(k)
            times, values = sample(a)
            names = a["m_ClipBindingConstant"]["pptrCurveMapping"]
            until = parts[j + 1][1] if j + 1 < len(parts) else math.inf
            if loops and length - 1e-3 > (times[-1] - clip_in) / speed:
                self.note("an animation that loops")
            i = 0
            bound = a["m_ClipBindingConstant"]["genericBindings"]
            if len(values) != sum((4 if b["attribute"] == 2 else 3) if b["typeID"] == 4 else 1 for b in bound):
                raise ValueError(f"{a['m_Name']}: {len(values)} curves, bound {bound}")
            for b in bound:
                at = paths.get(b["path"])
                if b["typeID"] == 4 and b["attribute"] == 2:
                    self.note("a quaternion curve")
                    i += 4
                    continue
                if at == node and b["typeID"] == 4 and b["attribute"] in (1, 4) and (any(off.values()) or any(turn.values())):
                    # one that moves its own animator is placed by the asset's offset (AnimationOffsetPlayable)
                    if b["attribute"] == 1:
                        values[i : i + 3] = turned(turn) @ values[i : i + 3] + np.array([[off[x]] for x in "xyz"])
                    elif turn["x"] or turn["y"] or np.abs(values[i : i + 2]).max() > 1e-3:
                        self.note("a turn on the root about more than z")
                    else:
                        values[i + 2] += turn["z"]
                for w in VECTORS[b["attribute"]] if b["typeID"] == 4 else (FIELDS.get((b["typeID"], b["attribute"])),):
                    v = values[i]
                    i += 1
                    if at is None or w is None:
                        if w is None:
                            self.note(f"an animated {b['typeID']}:{b['attribute']}")
                        continue
                    n_at = lambda s: start + (s - clip_in) / speed
                    if w == "sp":
                        steps, last = [], None
                        for s, x in zip(times, v):
                            pick = self.sprite(self.ref(k[0], names[int(round(x))])) if 0 <= int(round(x)) < len(names) else None
                            if pick != last or not steps:
                                steps.append([n_at(s), pick])
                                last = pick
                    else:
                        steps = [[n_at(s), x] for s, x in keys(times, v)]
                    # only what shows: from the clip's start (or the track's, held back from it) to the next one's
                    first = start if j else clock.n0
                    kept = curves.setdefault((at, w), [])
                    value = (lambda n: steps[max(0, sum(1 for s in steps if s[0] <= n) - 1)][1]) if w == "sp" else (lambda n: float(np.interp(n, [s[0] for s in steps], [s[1] for s in steps])))
                    lo, hi = max(first, clock.n0), min(until, clock.n1)
                    if hi <= lo and j:
                        continue
                    if kept and kept[-1][0] < lo:
                        kept.append([lo, kept[-1][1]])
                    kept.append([lo, value(lo)])
                    kept += [s for s in steps if lo < s[0] < hi]
                    if hi < math.inf and w != "sp" and steps[-1][0] > hi:
                        kept.append([hi, value(hi)])
        for key, ks in curves.items():
            out = [[round(clock.at(n), 4), v if isinstance(v, str) or v is None else round(float(v), 4)] for n, v in ks]
            thin = [out[0]]
            for x in out[1:]:
                if x != thin[-1]:
                    thin.append(x)
            if key in self.moves:
                self.note(f"two tracks move one thing ({key[1]})")
                late = thin[0][0]
                thin = [k for k in self.moves[key] if k[0] < late] + thin
            self.moves[key] = thin

    def dances(self, clips: list, tk, clock: Clock) -> list:
        """As export_stage_spine.py's dance() has them."""
        out, fades = [], {}
        for c in clips:
            if not clock.inside(c["m_Start"], c["m_Start"] + c["m_Duration"]):
                continue
            ak = self.ref(tk[0], c["m_Asset"])
            p = self.tree(ak)["template"]
            anim = self.ref(ak[0], p["animationReference"])
            name = self.tree(anim)["animationName"] if anim else None
            if name is None:
                self.note("a Spine animation that isn't in the dump")
                continue
            mix = max(c["m_BlendInDuration"], c["m_EaseInDuration"], 0) if p["useBlendDuration"] else p["mixDuration"]
            s = clock.at(c["m_Start"])
            row = [round(s, 4), round(clock.at(c["m_Start"] + c["m_Duration"]) - s, 4), round(c["m_ClipIn"], 4), round(c["m_TimeScale"] * clock.rate, 4), name, int(p["loop"]),
                   round(mix, 4) if p["customDuration"] else None, *([int(p["holdPrevious"]), round(p["alpha"], 4)] if p["holdPrevious"] or p["alpha"] != 1 else [])]
            out.append(row)
            fades[row[0], row[1]] = None if p["dontEndWithClip"] else round(p["endMixOutDuration"], 4)
        out.sort(key=lambda c: (c[0], c[1]))
        end, last, gaps = 0.0, None, []
        for c in out:
            if last is not None and c[0] >= end + 1 / 60:
                gaps.append([round(end, 4), 0, 0, 1, None, 0, last])
            if c[0] + c[1] >= end:
                end, last = c[0] + c[1], fades[c[0], c[1]]
        return sorted([*out, *gaps], key=lambda c: c[0])

    def run(self) -> dict:
        index: dict = {}
        self.walk(self.root, -1, index)
        director = next((k for k in self.components(self.root) if self.cls(k) == "PlayableDirector"), None)
        kids = [i for i, n in enumerate(self.nodes) if n["p"] == 0] if self.section else None
        if self.section:
            director = next((k for go, i in index.items() if i in kids for k in self.components(go) if self.cls(k) == "PlayableDirector"), None)
        if self.on_gauge:
            director = None
        length = self.timeline(director, index, lambda end: Clock(0, 0, end, 1)) if director else 0
        used = {s["renderer"]["mesh"] for s in self.systems}
        look = int(self.name.split("_")[3]) if self.special and self.name.split("_")[3].isdigit() else None
        return {"nodes": self.nodes, "sprites": self.sprites, "digits": {}, "scripts": [], "systems": self.systems, "meshes": {k: v for k, v in self.meshes.items() if k in used},
                "pages": self.pages, "clips": {},
                "time": {"len": r6(length), "on": [[k, v] for k, v in self.on.items()], "move": [[k, w, v] for (k, w), v in self.moves.items()], "ps": self.ps, "spine": self.spine,
                         "look": look, **({"kids": kids} if self.section and not director else {})}}


def wanted() -> list[str]:
    d = json.loads((DATA_OUT / "cards.json").read_text())
    appeals = {d["skills"][c["sa"]]["look"] for c in d["cards"] if c.get("sa")}
    appeals |= {s["look"] for k, s in d["skills"].items() if s["look"] > 0 and f"special_appeal_effect_{s['look']}" in INDEX.by_container}
    skills = {s["look"] for s in d["skills"].values() if f"skill_effect_{s['look']}_1" in INDEX.by_container}
    sections = json.loads((DATA_OUT / "sections.json").read_text())["sections"]
    actions = {e["a"] for s in sections for e in s["effects"]}
    print("section effects without a picture of their own:", sorted(a for a in actions if f"section_effect_{a}" not in INDEX.by_container))
    ui = [c for c in INDEX.by_container if c.startswith("skill_ui_effect_")]
    return ui + ["section_effect_fever"] + [f"section_effect_{a}" for a in sorted(actions) if f"section_effect_{a}" in INDEX.by_container] + [f"skill_effect_{k}_{i}" for k in sorted(skills) for i in (1, 2, 3)] + [f"special_appeal_effect_{k}" for k in sorted(appeals)]


def one(name: str) -> tuple[str, list[str], list[str], int]:
    try:
        e = Effect(name)
        d = e.run()
        path = OUT / f"{name}.json"
        path.write_text(json.dumps(d, ensure_ascii=False, separators=(",", ":"), allow_nan=False))
        return name, sorted(e.notes), sorted({n["sp3"]["k"] for n in e.nodes if "sp3" in n}), path.stat().st_size
    except Exception as e:  # noqa: BLE001 - say which one
        import traceback
        return name, ["FAILED " + traceback.format_exc()[-700:]], [], 0


if __name__ == "__main__":
    (OUT / "i").mkdir(parents=True, exist_ok=True)
    names = sys.argv[1:] or wanted()
    notes: dict[str, list[str]] = {}
    models: set[str] = set()
    size = 0
    with ProcessPoolExecutor(3) as pool:
        for name, found, keys_, n in pool.map(one, names, chunksize=4):
            size += n
            models |= set(keys_)
            for f in found:
                notes.setdefault(f, []).append(name)
    print(f"{len(names)} effects, {size // 1024} KB, {len(list((OUT / 'i').iterdir()))} pictures")
    for f, who in sorted(notes.items(), key=lambda x: -len(x[1])):
        print(f"  {len(who):4d}  {f}   ({who[0]})")
    there = {p.stem for p in (OUT.parent / "spine").glob("*.skel")}
    print("models not exported yet:", sorted(models - there) or "none")
