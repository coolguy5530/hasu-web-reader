#!/usr/bin/env python3
"""Export the gacha pull animation scene (#156) from the client's built-in data, for a web port.

The pull animation is the APK's scene `level51` ("GetCardAnimation", in assets/bin/Data/data.unity3d): a camera,
`AnimationRoot` with `PackPlayable` (PackAnimationPlayer + a PlayableDirector on PackTimelineOneGradeUp) and
`CardPlayable` (CardAnimationPlayer + a PlayableDirector on CardTimeline), SpriteRenderers, 583 ParticleSystems,
and a screen-space Canvas (card info, skip button, white block, the UR movie). Its timelines and AnimationClips live
in sharedassets51.assets (+ sharedassets45.assets: card_open_* clips and effect_gacha_white_outTimeline). How the
game's code plays them (which group is unmuted, when it waits for a tap, what each marker does) is in
.inspect-tmp/gacha156/phase0/notes_animation.md; this script only carries the data across, unchanged.

Writes, under --out (default: the main checkout's public/assets/gacha/anim/, git-ignored; not uploaded):

scene.json
  {"format": "gacha-anim/1", "source": {...}, "fps": 60 (the timelines' frame rate),
   "camera": {"path", "node", "orthographic": false, "fov" (vertical, degrees), "size" (orthographicSize, unused
     while perspective), "pos", "euler", "near", "far", "clearFlags", "background", "aspect_note"},
   "sortingLayers": [{"name", "id" (uniqueID), "value"}] (TagManager order; value = index - Default's index),
   "nodes": [node, ...]  every GameObject of the scene's roots (GetCardAnimationSceneController, AnimationCamera,
     CustomInput, AnimationRoot, Canvas), depth-first, parents before children, children in Transform order:
     {"id", "path", "name", "parent" (id | -1), "active" (m_IsActive as stored), "layer",
      "pos", "euler", "scale" (local; Unity units, left-handed; euler = Quaternion.eulerAngles, ZXY, in -180..180),
      "quat" [x, y, z, w] (the stored local rotation; euler is derived from it),
      SpriteRenderer (when present): "sprite" (name | null: set by code), "color" [r, g, b, a], "sortingLayer",
        "sortingLayerValue", "order", "flip" [x, y], "drawMode", "size" [w, h], "material", "blend" (from the blend
        factors of the material's compiled shader: (SrcAlpha, OneMinusSrcAlpha) "alpha", (SrcAlpha, One) "additive",
        (One, OneMinusSrcAlpha) "premultiplied": Sprites/Default, whose fragment multiplies rgb by alpha, so a sprite
        draws as plain alpha blending), "maskInteraction" (0 none, 1 visible inside the SpriteMask, 2 outside),
        "enabled", "spriteSortPoint", "materialInfo" (shader, factors, properties) for a shader other than
        Sprites/Default,
      "rect" (RectTransform): {"anchorMin", "anchorMax", "pivot", "sizeDelta", "anchoredPosition"},
      "image" (Image / RawImage): {"class", "sprite" | "texture", "color", "type", "preserveAspect", "fillMethod",
        "fillAmount", "fillOrigin", "fillClockwise", "raycast", "material", "enabled", "ppuMultiplier"},
      "text" (TextMeshProUGUI / Text): {"class", "text", "font", "size", "autoSize" [min, max] | null, "color",
        "align" [h, v], "style", "spacing", "enabled"},
      "canvas" {"renderMode", "sortingOrder", "sortingLayerID", "overrideSorting", "pixelPerfect", "planeDistance",
        "scaler": CanvasScaler fields | null}, "canvasGroup" {"alpha", "interactable", "blocksRaycasts"},
      "sortingGroup" {"sortingLayer", "order"}, "spriteMask" {"sprite", "alphaCutoff", "range" [front, back] ...},
      "animator" {"controller"}, "director" {"timeline", "playOnAwake", "wrapMode", "updateMode", "initialTime"},
      "video" {"looping", "playOnAwake", "renderMode"} (VideoPlayer; the game plays CRI .usm movies instead),
      "particle": "<ParticleSystem path id>" | null (the key in particles.json),
      "script": "<MonoBehaviour class names, comma separated>" | null,
      "mb": [{"class", "enabled", "fields"}]  the MonoBehaviours' serialized fields (not for Image/Text/TMP/
        CanvasScaler, summarised above), PPtrs resolved: {"node": id} for a GameObject/component in the scene (plus
        "component": its type), {"sprite": name}, {"clip": name}, {"timeline": name}, else {"asset": "Type:name"}}
   "sprites": {name: {"file": "sprites/<name>.webp", "w", "h" (the sprite rect in px; a tightly packed sprite is
     padded back to it), "pivot" [x, y] (normalized, from the rect's bottom left), "ppu" (pixelsPerUnit), "border"
     [l, b, r, t] (px)}}: every sprite a SpriteRenderer, Image, SpriteMask or MonoBehaviour field in the scene points
     at (pack art, card art, unit logos and UR backgrounds are downloaded assets set by code: not here),
   "clips": {name: {"file", "length" (s), "sampleRate", "loop" (m_LoopTime), "root": node id (the Animator's
     GameObject the clip is played on: the AnimationTrack's binding) | null, "roots": [ids] (all of them),
     "usedBy": [timeline names], "events": [...], "curves": [curve]},
     curve = {"path" (relative to the root), "node" (id | null), "component" (Transform, GameObject, SpriteRenderer,
       ParticleSystem, MonoBehaviour:<class>, ...), "prop", "type" ("float" | "bool" | "int"),
       "storage" ("streamed" | "dense" | "constant"), "keys": [[t, value, inSlope, outSlope], ...]}
     prop names: localPosition.x|y|z, localRotation.x|y|z|w, localScale.x|y|z, localEulerAngles.x|y|z (degrees;
     rotation = Euler ZXY: q = qy * qx * qz), m_IsActive, m_Color.r|g|b|a, m_SortingOrder, material.<name>.r|g|b|a
     (material property bindings: attribute = CRC32(name) & 0x0FFFFFFF | component << 28, components 4..7 = r..a),
     and serialized property paths for other components (e.g. a ParticleSystem module field), resolved by matching
     the binding's attribute (CRC32 of the property path) against the bound component's own type tree. An unresolved
     one keeps "attr#<n>" and is listed in README.txt.
     keys are Unity Hermite keys (time, value, inSlope, outSlope; time from clip start). A build stores a streamed
     curve as one cubic per key, f(dt) = ((c0 dt + c1) dt + c2) dt + c3, so value = c3, outSlope = c2 and inSlope
     = the previous cubic's derivative at the key; a jump (the previous cubic not ending at the key's value) is a
     stepped key: outSlope null on the key before it (Unity's infinite tangent). Dense curves (frames sampled at
     sampleRate, played linearly) become one key per frame with the neighbouring segments' slopes, constant curves
     one key. The script checks the keys against the stored cubics/frames at 60 fps (printed as "max key error").
   "timelines": {name: {"file", "class", "unused" (true for PackTimelineOne: no code plays it), "frameRate",
     "durationMode", "fixedDuration", "duration" (latest clip end / marker over unmuted tracks, groups muted as
     stored), "groupEnd": {group: end}, "director": node id | null, "playOnAwake", "wrapMode", "updateMode",
     "groups": [{"name", "muted"}],
     "tracks": [{"name", "type", "group" (enclosing GroupTrack | null), "parent" (index of a parent non-group track,
       an override track's) | null, "muted" (its own m_Muted), "binding": node id | null, "bindingComponent"
       (Animator, GameObject, MonoBehaviour:<class>, ...), "fields" {track fields: postPlaybackState,
       infiniteClip, offsets...},
       "clips": [{"start", "duration", "clipIn", "timeScale", "displayName", "asset" (AnimationClip name for an
         AnimationPlayableAsset, else the clip class: PackStateClip, CardStateClip, AwaitTapClip, PlayMovieClip,
         OneshotActivationClip, ControlPlayableAsset, ActivationPlayableAsset, GameParticleSystemClip),
         "fields" {the asset's serialized fields; ControlPlayableAsset sourceGameObject -> {"node": id} through the
           director's exposed references}, "preExtrapolation", "postExtrapolation" (TimelineClip.ClipExtrapolation:
         0 None, 1 Hold, 2 Loop, 3 PingPong, 4 Continue), "preExtrapolationTime", "postExtrapolationTime",
         "easeIn", "easeOut", "blendIn", "blendOut" (-1 = no blend), "blendInCurveMode", "blendOutCurveMode"}],
       "markers": [{"time", "type", "fields"}]}],
     "markers": [...] (the timeline's own marker track, if any)}}
   "unresolved": {...} (also in README.txt)}

particles.json
  {"systems": {"<ParticleSystem path id>": system}, "textures": {name: "textures/<name>.webp"},
   "meshes": {name: {"position", "uv", "index"}}}
  system = scripts/export_live_effects.py's system() output (the format src/live/particles.ts plays: main module,
  "emission", "shape", "velocity", "limit", "force", "colorOverLife", "sizeOverLife", "rotationOverLife", "noise",
  "uv", "renderer", "material"; curves {"s", "k", "kmin", "max", "min"}, keys [t, v, inSlope, outSlope]) with
  "windows": null (no live timeline: the scene's tracks and active flags decide when a system plays) and "pos"/"rot"/
  "scale" at the scene's rest pose, plus:
    "node", "playOnAwake", "autoRandomSeed", "randomSeed", "useUnscaledTime", "simulationSpeed", "emitterVelocityMode",
    "stopAction", "cullingMode", "ringBufferMode", "sorting" {"layer", "layerValue", "order", "fudge", "sortMode",
    "enabled", "maskInteraction", "pivot", "flip", "minSize", "allowRoll", "renderMode"},
    "material" in particles.ts's shape {name, tex, st, base, emissionTex, emission, src, dst, cutoff, cull} also for
    the game's legacy Mobile/Particles shaders (tex = _MainTex, base white: those shaders are texture × vertex
    colour; src/dst/cull from the compiled shader's own render state), plus "shader", "blend" ("alpha", "additive",
    "premultiplied", ...) and "props" (the material's floats/colours),
    "raw": {module: type tree} for every enabled module particles.ts doesn't port (TrailModule, SizeBySpeedModule
    in this scene; also listed in "unported"), and "rendererEnabled".
textures/<name>.webp  the particle materials' textures (lossless).
sprites/<name>.webp   the sprites above (lossless).
README.txt            counts, sizes and what's unresolved.

Not exported: the downloaded art the code sets at run time (pack art and the 19 pack turn frames, card art, unit
logos, UR backgrounds, the UR movies, voices, SE, BGM; names in notes_animation.md), the TMP font atlases, and
VideoPlayer content (the game plays CRI movies through UrVideoSet).

Usage (needs the il2cpp type tree generator for the MonoBehaviours):
  uv run --with TypeTreeGeneratorAPI python -I scripts/export_gacha_anim.py [--apk PATH] [--out DIR]
The APK is untrusted input: always run with `python -I`. Takes about 20 s. (The type tree generator prints
"Error generating tree nodes" four times: PackTimelineOne's leftover open-generic track/clip objects, no fields.)
"""
from __future__ import annotations

import argparse
import collections
import io
import json
import math
import sys
import zipfile
import zlib
from pathlib import Path

import numpy as np
import UnityPy
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))  # python -I leaves the script dir off sys.path
import export_live_effects as LE  # noqa: E402
import unity_assets as UA  # noqa: E402
from build_live_index import DATA  # noqa: E402

DEFAULT_APK = DATA / ".inspect-tmp" / "llll-alfa" / "dl" / "L4-5.1.0-localify-patched.apk"
DEFAULT_OUT = DATA / "public" / "assets" / "gacha" / "anim"
PHASE0_CLIPS = DATA / ".inspect-tmp" / "gacha156" / "phase0" / "timelines" / "animation_clips.json"
UNITY = "2022.3.62f2"
SCENE = "level51"
CLIP_FILES = ("sharedassets51.assets", "sharedassets45.assets")
TIMELINE_CLASSES = {"TimelineAsset", "PackTimelineAsset", "CardTimelineAsset", "GetCardTimelineAsset"}
UNUSED_TIMELINES = {"PackTimelineOne"}  # notes_animation.md 4: no code or director plays it

# Unity class ids of the components a generic binding can point at
TYPE_NAMES = {1: "GameObject", 4: "Transform", 23: "MeshRenderer", 95: "Animator", 114: "MonoBehaviour",
              198: "ParticleSystem", 199: "ParticleSystemRenderer", 212: "SpriteRenderer", 223: "Canvas",
              224: "RectTransform", 225: "CanvasGroup", 320: "PlayableDirector", 328: "VideoPlayer", 331: "SpriteMask"}
TRANSFORM_PROPS = {1: ("localPosition", "xyz"), 2: ("localRotation", "xyzw"), 3: ("localScale", "xyz"),
                   4: ("localEulerAngles", "xyz")}
# properties to name a binding by when its object isn't in the scene (no type tree to match against)
COMMON_PROPS = {zlib.crc32(n.encode()): n for n in ["m_IsActive", "m_Enabled", "m_SortingOrder", "m_Alpha",
                                                     *(f"m_Color.{c}" for c in "rgba")]}
MATERIAL_BINDING = 22  # GenericBinding.customType of a material property (export_tears.py)
BLEND_NAMES = {(5, 10): "alpha", (5, 1): "additive", (1, 1): "add", (1, 10): "premultiplied", (2, 0): "multiply",
               (0, 3): "multiply", (2, 3): "multiply2x", (4, 1): "screen", (1, 6): "screen", (1, 0): "opaque"}
UI_SUMMARISED = {"Image", "RawImage", "TextMeshProUGUI", "TextMeshPro", "Text", "CanvasScaler"}
MB_SKIP = {"m_GameObject", "m_Enabled", "m_EditorHideFlags", "m_EditorClassIdentifier", "m_Script", "m_Name",
           "m_ObjectHideFlags", "m_OnClick", "m_OnCullStateChanged", "m_Navigation"}


def r6(x) -> float:
    return round(float(x), 6)


def v3(d) -> list[float]:
    return [r6(d[k]) for k in "xyz"]


def v2(d) -> list[float]:
    return [r6(d[k]) for k in "xy"]


def rgba(d) -> list[float]:
    return [r6(d[k]) for k in "rgba"]


def euler(q: dict) -> list[float]:
    """Quaternion.eulerAngles (Unity's ZXY order), each in -180..180."""
    x, y, z, w = q["x"], q["y"], q["z"], q["w"]
    ex = math.degrees(math.asin(max(-1.0, min(1.0, 2 * (w * x - y * z)))))
    ey = math.degrees(math.atan2(2 * (w * y + x * z), 1 - 2 * (x * x + y * y)))
    ez = math.degrees(math.atan2(2 * (w * z + x * y), 1 - 2 * (x * x + z * z)))
    return [r6(0.0 if abs(a) < 5e-7 else a) for a in (ex, ey, ez)]


class Data:
    """The APK's built-in data (data.unity3d + unity default resources), MonoBehaviour type trees generated from
    libil2cpp.so + global-metadata.dat, and cross-file PPtr resolution."""

    def __init__(self, apk: Path):
        from UnityPy.helpers.TypeTreeGenerator import TypeTreeGenerator
        z = zipfile.ZipFile(apk)
        self.env = UnityPy.Environment()
        self.env.load_file(z.read("assets/bin/Data/data.unity3d"), name="data.unity3d")
        self.env.load_file(z.read("assets/bin/Data/unity default resources"), name="unity default resources")
        g = TypeTreeGenerator(UNITY)
        g.load_il2cpp(z.read("lib/arm64-v8a/libil2cpp.so"), z.read("assets/bin/Data/Managed/Metadata/global-metadata.dat"))
        get_nodes = g.get_nodes

        def nodes(assembly, cls):
            ns = get_nodes(assembly[:-4] if assembly.endswith(".dll") else assembly, cls)
            for n in ns:  # the generator leaves m_Enabled unaligned; Unity aligns it
                if n.m_Level == 1 and n.m_Name == "m_Enabled":
                    n.m_MetaFlag |= 0x4000
            return ns
        g.get_nodes = nodes
        self.env.typetree_generator = g
        self.objs: dict[tuple[str, int], object] = {}
        for o in self.env.objects:
            self.objs[(o.assets_file.name.lower(), o.path_id)] = o
        self._tt: dict = {}
        self._script: dict = {}

    @staticmethod
    def fname(o) -> str:
        return o.assets_file.name.lower()

    def key(self, o) -> tuple[str, int]:
        return (self.fname(o), o.path_id)

    def resolve(self, src, ptr):
        if not ptr:
            return None
        if isinstance(ptr, dict):
            fid, pid = ptr.get("m_FileID"), ptr.get("m_PathID")
        else:
            fid, pid = ptr.file_id, ptr.path_id
        if not pid:
            return None
        af = src.assets_file
        fn = af.name.lower() if fid == 0 else af.externals[fid - 1].path.lower().split("/")[-1]
        return self.objs.get((fn, pid))

    def tt(self, o) -> dict:
        k = self.key(o)
        if k not in self._tt:
            try:
                self._tt[k] = o.read_typetree()
            except Exception as e:  # noqa: BLE001
                self._tt[k] = {"__error__": f"{type(e).__name__}: {e}"}
        return self._tt[k]

    def script(self, o) -> str | None:
        k = self.key(o)
        if k not in self._script:
            name = None
            so = self.resolve(o, self.tt(o).get("m_Script"))
            if so is not None:
                name = so.read().m_ClassName or None
            self._script[k] = name
        return self._script[k]

    def name(self, o) -> str | None:
        if o.type.name == "MonoBehaviour":
            return self.tt(o).get("m_Name")
        try:
            return o.peek_name()
        except Exception:  # noqa: BLE001
            return None

    def go_of(self, c):
        return c if c.type.name == "GameObject" else self.resolve(c, self.tt(c).get("m_GameObject"))

    def components(self, go) -> list:
        return [c for cp in self.tt(go).get("m_Component", []) if (c := self.resolve(go, cp.get("component", cp)))]


# ---------------------------------------------------------------------------
# Materials
# ---------------------------------------------------------------------------


class Materials:
    def __init__(self, d: Data):
        self.d = d
        self.textures: dict[str, object] = {}  # texture name -> Texture2D object (particles' only)
        self._cache: dict = {}

    def shader_state(self, sh) -> dict:
        """The first pass's blend factors and culling from the compiled shader (ParsedForm); a factor bound to a
        material property ([_SrcBlend]) comes back as its name."""
        out = {"src": None, "dst": None, "cull": None, "zwrite": None}
        try:
            st = sh.read().m_ParsedForm.m_SubShaders[0].m_Passes[0].m_State
        except Exception:  # noqa: BLE001
            return out
        for k, fv in (("src", st.rtBlend0.srcBlend), ("dst", st.rtBlend0.destBlend), ("cull", st.culling),
                      ("zwrite", st.zWrite)):
            out[k] = fv.name if fv.name and fv.name != "<noninit>" else int(fv.val)
        return out

    def describe(self, src, ptr, want_tex: bool = False) -> dict | None:
        mo = self.d.resolve(src, ptr)
        if mo is None:
            return None
        k = (self.d.key(mo), want_tex)
        if k in self._cache:
            return self._cache[k]
        mt = self.d.tt(mo)
        sh = self.d.resolve(mo, mt.get("m_Shader"))
        shader = sh.read().m_ParsedForm.m_Name if sh is not None else None
        props = mt["m_SavedProperties"]
        floats = {n: (r6(v) if math.isfinite(v) else None) for n, v in props["m_Floats"]}
        colors = {n: [r6(c[ch]) if math.isfinite(c[ch]) else None for ch in "rgba"] for n, c in props["m_Colors"]}
        state = self.shader_state(sh) if sh is not None else {}

        def factor(key):
            v = state.get(key)
            if isinstance(v, str):
                v = floats.get(v)
            return int(v) if v is not None else None
        src_f, dst_f, cull = factor("src"), factor("dst"), factor("cull")
        tex, st = None, [1, 1, 0, 0]
        for slot in ("_BaseMap", "_MainTex"):
            te = dict(props["m_TexEnvs"]).get(slot)
            if te and te["m_Texture"]["m_PathID"]:
                to = self.d.resolve(mo, te["m_Texture"])
                if to is not None:
                    tex = to.peek_name()
                    st = [r6(te["m_Scale"]["x"]), r6(te["m_Scale"]["y"]), r6(te["m_Offset"]["x"]), r6(te["m_Offset"]["y"])]
                    if want_tex:
                        self.textures.setdefault(tex, to)
                    break
        out = {"name": mt["m_Name"], "shader": shader, "tex": tex, "st": st,
               "blend": BLEND_NAMES.get((src_f, dst_f), f"{src_f},{dst_f}" if src_f is not None else None),
               "src": src_f, "dst": dst_f, "cull": cull,
               "keywords": mt.get("m_ValidKeywords") or (mt.get("m_ShaderKeywords") or "").split(),
               "colors": colors, "floats": floats}
        self._cache[k] = out
        return out


# ---------------------------------------------------------------------------
# Scene graph
# ---------------------------------------------------------------------------


class Scene:
    def __init__(self, d: Data, mats: Materials, clip_names: dict[tuple, str]):
        self.d, self.mats, self.clip_names = d, mats, clip_names
        self.nodes: list[dict] = []
        self.go_id: dict[tuple, int] = {}  # GameObject key -> node id
        self.comp_node: dict[tuple, int] = {}  # component key -> node id
        self.go_obj: list = []  # node id -> GameObject object
        self.tr_tt: dict[int, dict] = {}  # node id -> Transform type tree
        self.sprite_refs: dict[tuple, object] = {}  # Sprite key -> object
        self.unresolved_sprites: list[str] = []
        layers = next(d.tt(o)["m_SortingLayers"] for o in d.env.objects if o.type.name == "TagManager")
        di = next((i for i, l in enumerate(layers) if l["uniqueID"] == 0), 0)
        self.sorting_layers = [{"name": l["name"], "id": l["uniqueID"], "value": i - di} for i, l in enumerate(layers)]
        self.layer_by_id = {l["id"]: l for l in self.sorting_layers}
        roots = []
        for (f, p), o in sorted(d.objs.items(), key=lambda kv: kv[0][1]):
            if f == SCENE and o.type.name in ("Transform", "RectTransform"):
                t = d.tt(o)
                if not t["m_Father"]["m_PathID"]:
                    roots.append(o)
        for tr in roots:
            self._walk(tr, -1, "")
        for n, go in zip(self.nodes, self.go_obj):
            self._components(n, go)

    def _walk(self, tr, parent: int, prefix: str):
        d = self.d
        t = d.tt(tr)
        go = d.resolve(tr, t["m_GameObject"])
        gt = d.tt(go)
        nid = len(self.nodes)
        path = prefix + gt["m_Name"]
        node = {"id": nid, "path": path, "name": gt["m_Name"], "parent": parent, "active": bool(gt["m_IsActive"]),
                "layer": gt["m_Layer"], "pos": v3(t["m_LocalPosition"]), "euler": euler(t["m_LocalRotation"]),
                "scale": v3(t["m_LocalScale"]), "quat": [r6(t["m_LocalRotation"][k]) for k in "xyzw"]}
        self.nodes.append(node)
        self.go_obj.append(go)
        self.tr_tt[nid] = t
        self.go_id[d.key(go)] = nid
        for c in d.components(go):
            self.comp_node[d.key(c)] = nid
        for ch in t.get("m_Children", []):
            co = d.resolve(tr, ch)
            if co is not None:
                self._walk(co, nid, path + "/")

    def sprite_name(self, src, ptr) -> str | None:
        so = self.d.resolve(src, ptr)
        if so is None:
            if ptr and ptr.get("m_PathID"):
                self.unresolved_sprites.append(f"{src.type.name} {src.path_id}: {ptr}")
            return None
        self.sprite_refs[self.d.key(so)] = so
        return so.peek_name()

    def ref(self, src, v):
        """A PPtr in a MonoBehaviour field, resolved to something the port can use."""
        o = self.d.resolve(src, v)
        if o is None:
            return None if not v.get("m_PathID") else {"unresolved": [v.get("m_FileID"), v.get("m_PathID")]}
        k = self.d.key(o)
        t = o.type.name
        if k in self.go_id:
            return {"node": self.go_id[k]}
        if k in self.comp_node:
            r = {"node": self.comp_node[k], "component": t}
            if t == "MonoBehaviour":
                r["component"] = f"MonoBehaviour:{self.d.script(o)}"
            return r
        if t == "Sprite":
            return {"sprite": self.sprite_name(src, v)}
        if t == "AnimationClip":
            return {"clip": self.clip_names.get(k, o.peek_name())}
        if t == "MonoBehaviour" and self.d.script(o) in TIMELINE_CLASSES:
            return {"timeline": self.d.name(o)}
        return {"asset": f"{t}:{self.d.name(o)}"}

    def fields(self, src, v):
        if isinstance(v, dict):
            if set(v) == {"m_FileID", "m_PathID"}:
                return self.ref(src, v)
            return {k: self.fields(src, x) for k, x in v.items() if k not in MB_SKIP}
        if isinstance(v, list):
            return [self.fields(src, x) for x in v]
        if isinstance(v, float):
            return r6(v) if math.isfinite(v) else None
        if isinstance(v, (bytes, bytearray)):
            return f"<{len(v)} bytes>"
        return v

    def _components(self, n: dict, go):
        d = self.d
        scripts, mbs = [], []
        n["particle"] = None
        for c in d.components(go):
            t = c.type.name
            tt = d.tt(c)
            if t == "RectTransform":
                n["rect"] = {"anchorMin": v2(tt["m_AnchorMin"]), "anchorMax": v2(tt["m_AnchorMax"]), "pivot": v2(tt["m_Pivot"]),
                             "sizeDelta": v2(tt["m_SizeDelta"]), "anchoredPosition": v2(tt["m_AnchoredPosition"])}
            elif t == "SpriteRenderer":
                mat = self.mats.describe(c, (tt.get("m_Materials") or [None])[0])
                layer = self.layer_by_id.get(tt["m_SortingLayerID"], {})
                n.update({"sprite": self.sprite_name(c, tt["m_Sprite"]), "color": rgba(tt["m_Color"]),
                          "sortingLayer": layer.get("name"), "sortingLayerValue": layer.get("value"),
                          "order": tt["m_SortingOrder"], "flip": [bool(tt["m_FlipX"]), bool(tt["m_FlipY"])],
                          "drawMode": tt["m_DrawMode"], "size": v2(tt["m_Size"]),
                          "material": mat["name"] if mat else None, "blend": mat["blend"] if mat else None,
                          "maskInteraction": tt.get("m_MaskInteraction", 0), "enabled": bool(tt["m_Enabled"]),
                          "spriteSortPoint": tt.get("m_SpriteSortPoint", 0)})
                if mat and mat["shader"] != "Sprites/Default":
                    n["materialInfo"] = {k: mat[k] for k in ("shader", "src", "dst", "cull", "keywords", "colors", "floats")}
            elif t == "ParticleSystem":
                n["particle"] = str(c.path_id)
            elif t == "Camera":
                n["camera"] = {"orthographic": bool(tt["orthographic"]), "fov": r6(tt["field of view"]),
                               "size": r6(tt["orthographic size"]), "near": r6(tt["near clip plane"]),
                               "far": r6(tt["far clip plane"]), "clearFlags": tt["m_ClearFlags"],
                               "background": rgba(tt["m_BackGroundColor"]), "depth": r6(tt["m_Depth"])}
            elif t == "Canvas":
                n["canvas"] = {"renderMode": tt["m_RenderMode"], "sortingOrder": tt["m_SortingOrder"],
                               "sortingLayerID": tt["m_SortingLayerID"], "overrideSorting": bool(tt["m_OverrideSorting"]),
                               "pixelPerfect": bool(tt["m_PixelPerfect"]), "planeDistance": r6(tt["m_PlaneDistance"]),
                               "camera": (self.ref(c, tt["m_Camera"]) or {}).get("node"), "scaler": None}
            elif t == "CanvasGroup":
                n["canvasGroup"] = {"alpha": r6(tt["m_Alpha"]), "interactable": bool(tt["m_Interactable"]),
                                    "blocksRaycasts": bool(tt["m_BlocksRaycasts"])}
            elif t == "SortingGroup":
                layer = self.layer_by_id.get(tt["m_SortingLayerID"], {})
                n["sortingGroup"] = {"sortingLayer": layer.get("name"), "order": tt["m_SortingOrder"],
                                     "sortAtRoot": bool(tt.get("m_SortAtRoot", 0))}
            elif t == "SpriteMask":
                n["spriteMask"] = {"sprite": self.sprite_name(c, tt["m_Sprite"]), "alphaCutoff": r6(tt["m_MaskAlphaCutoff"]),
                                   "range": [tt.get("m_FrontSortingOrder"), tt.get("m_BackSortingOrder")],
                                   "isCustomRange": bool(tt.get("m_IsCustomRangeActive")), "enabled": bool(tt["m_Enabled"])}
            elif t == "Animator":
                ctl = d.resolve(c, tt["m_Controller"])
                n["animator"] = {"controller": ctl.peek_name() if ctl is not None else None}
            elif t == "PlayableDirector":
                ta = d.resolve(c, tt["m_PlayableAsset"])
                n["director"] = {"timeline": d.name(ta) if ta is not None else None, "playOnAwake": bool(tt["m_InitialState"]),
                                 "wrapMode": tt["m_WrapMode"], "updateMode": tt["m_DirectorUpdateMode"],
                                 "initialTime": r6(tt["m_InitialTime"])}
            elif t == "VideoPlayer":
                n["video"] = {"looping": bool(tt["m_Looping"]), "playOnAwake": bool(tt["m_PlayOnAwake"]),
                              "renderMode": tt["m_RenderMode"]}
            elif t == "MonoBehaviour":
                cls = d.script(c) or "?"
                scripts.append(cls)
                if "__error__" in tt:
                    mbs.append({"class": cls, "error": tt["__error__"]})
                    continue
                if cls in ("Image", "RawImage"):
                    img = {"class": cls, "color": rgba(tt["m_Color"]), "raycast": bool(tt.get("m_RaycastTarget")),
                           "enabled": bool(tt["m_Enabled"])}
                    mat = self.mats.describe(c, tt.get("m_Material"))
                    img["material"] = mat["name"] if mat else None
                    if mat:
                        img["blend"] = mat["blend"]
                    if cls == "Image":
                        img.update({"sprite": self.sprite_name(c, tt["m_Sprite"]), "type": tt["m_Type"],
                                    "preserveAspect": bool(tt["m_PreserveAspect"]), "fillMethod": tt["m_FillMethod"],
                                    "fillAmount": r6(tt["m_FillAmount"]), "fillOrigin": tt["m_FillOrigin"],
                                    "fillClockwise": bool(tt["m_FillClockwise"]), "fillCenter": bool(tt["m_FillCenter"]),
                                    "ppuMultiplier": r6(tt.get("m_PixelsPerUnitMultiplier", 1))})
                    else:
                        to = d.resolve(c, tt["m_Texture"])
                        img.update({"texture": to.peek_name() if to is not None else None,
                                    "uvRect": [r6(tt["m_UVRect"][k]) for k in ("x", "y", "width", "height")]})
                    n["image"] = img
                elif cls in ("TextMeshProUGUI", "TextMeshPro"):
                    font = d.resolve(c, tt.get("m_fontAsset"))
                    n["text"] = {"class": cls, "text": tt.get("m_text"), "font": d.name(font) if font is not None else None,
                                 "size": r6(tt["m_fontSize"]),
                                 "autoSize": [r6(tt["m_fontSizeMin"]), r6(tt["m_fontSizeMax"])] if tt.get("m_enableAutoSizing") else None,
                                 "color": rgba(tt["m_fontColor"]), "align": [tt.get("m_HorizontalAlignment"), tt.get("m_VerticalAlignment")],
                                 "style": tt.get("m_fontStyle"), "spacing": {"char": r6(tt.get("m_characterSpacing", 0)), "line": r6(tt.get("m_lineSpacing", 0))},
                                 "wrap": bool(tt.get("m_enableWordWrapping")), "overflow": tt.get("m_overflowMode"),
                                 "enabled": bool(tt["m_Enabled"])}
                elif cls == "Text":
                    fd = tt.get("m_FontData", {})
                    font = d.resolve(c, fd.get("m_Font"))
                    n["text"] = {"class": cls, "text": tt.get("m_Text"), "font": font.peek_name() if font is not None else None,
                                 "size": fd.get("m_FontSize"), "autoSize": [fd.get("m_MinSize"), fd.get("m_MaxSize")] if fd.get("m_BestFit") else None,
                                 "color": rgba(tt["m_Color"]), "align": fd.get("m_Alignment"), "style": fd.get("m_FontStyle"),
                                 "spacing": {"line": r6(fd.get("m_LineSpacing", 1))}, "enabled": bool(tt["m_Enabled"])}
                elif cls == "CanvasScaler":
                    sc = {k[2].lower() + k[3:]: self.fields(c, v) for k, v in tt.items() if k.startswith("m_") and k not in MB_SKIP}
                    n.setdefault("canvas", {})["scaler"] = sc
                else:
                    mbs.append({"class": cls, "enabled": bool(tt.get("m_Enabled", 1)), "fields": self.fields(c, tt)})
        n["script"] = ", ".join(scripts) or None
        if mbs:
            n["mb"] = mbs
        if "sprite" not in n:
            n["sprite"] = None

    # the transform helpers export_live_effects.system() calls (tp = node id)
    @property
    def tr(self):
        return self.tr_tt

    def chain(self, nid: int) -> list[int]:
        out = []
        while nid >= 0:
            out.append(nid)
            nid = self.nodes[nid]["parent"]
        return out

    def path(self, nid: int) -> str:
        return self.nodes[nid]["path"]

    def local(self, nid: int) -> np.ndarray:
        t = self.tr_tt[nid]
        m = np.eye(4)
        s = t["m_LocalScale"]
        m[:3, :3] = LE.q2m(t["m_LocalRotation"]) * [s["x"], s["y"], s["z"]]
        m[:3, 3] = [t["m_LocalPosition"][k] for k in "xyz"]
        return m

    def world(self, nid: int) -> np.ndarray:
        m = np.eye(4)
        for t in self.chain(nid):
            m = self.local(t) @ m
        return m

    def lossy(self, nid: int) -> list[float]:
        s = np.ones(3)
        for t in self.chain(nid):
            ls = self.tr_tt[t]["m_LocalScale"]
            s *= [ls["x"], ls["y"], ls["z"]]
        return [r6(v) for v in s]

    def rotation(self, nid: int) -> list[float]:
        q = np.array([0.0, 0.0, 0.0, 1.0])
        for t in self.chain(nid):
            lq = self.tr_tt[t]["m_LocalRotation"]
            q = LE.qmul([lq["x"], lq["y"], lq["z"], lq["w"]], q)
        return [r6(v) for v in q]

    def descendants(self, nid: int) -> list[tuple[int, str]]:
        """(node id, path relative to nid) for nid and everything under it."""
        out = [(nid, "")]
        base = len(self.nodes[nid]["path"]) + 1
        pre = self.nodes[nid]["path"] + "/"
        for n in self.nodes:
            if n["path"].startswith(pre):
                out.append((n["id"], n["path"][base:]))
        return out


# ---------------------------------------------------------------------------
# AnimationClips
# ---------------------------------------------------------------------------


def leaf_paths(v, prefix: str = "") -> list[str]:
    """Dotted property paths of a type tree's leaves (no arrays): the names a generic binding's attribute hashes."""
    out = []
    if isinstance(v, dict):
        if prefix:
            out.append(prefix)
        for k, x in v.items():
            out += leaf_paths(x, f"{prefix}.{k}" if prefix else k)
    elif not isinstance(v, list) and prefix:
        out.append(prefix)
    return out


def hermite_keys(times: np.ndarray, coeffs: np.ndarray, start: float, stop: float) -> tuple[list, int]:
    """Streamed cubics -> Unity keys [t, value, inSlope, outSlope]; returns the keys and how many steps it found."""
    ok = np.isfinite(times) & (times > -1e30)
    t, c = times[ok], coeffs[ok]
    if len(t) == 0:  # only the -inf frame: a constant
        return [[r6(start), r6(coeffs[-1][3]), 0.0, 0.0]], 0
    keys, steps = [], 0
    for k in range(len(t)):
        val, out_s = c[k][3], c[k][2]
        if k == 0:
            in_s = 0.0
        else:
            dt = t[k] - t[k - 1]
            p = c[k - 1]
            end = ((p[0] * dt + p[1]) * dt + p[2]) * dt + p[3]
            in_s = (3 * p[0] * dt + 2 * p[1]) * dt + p[2]
            if abs(end - val) > 1e-4 * max(1.0, abs(val)):
                keys[-1][3] = None  # stepped: the key before holds its value until this one
                steps += 1
        keys.append([r6(t[k] - start), r6(val), None if not math.isfinite(in_s) else r6(in_s),
                     None if not math.isfinite(out_s) else r6(out_s)])
    return keys, steps


def eval_keys(keys: list, ts: np.ndarray) -> np.ndarray:
    """Unity's Hermite evaluation of exported keys (stepped where a tangent is null), clamped at the ends."""
    kt = np.array([k[0] for k in keys])
    out = np.empty(len(ts))
    for i, x in enumerate(ts):
        j = np.searchsorted(kt, x, side="right") - 1
        if j < 0:
            out[i] = keys[0][1]
            continue
        if j >= len(keys) - 1:
            out[i] = keys[-1][1]
            continue
        a, b = keys[j], keys[j + 1]
        if a[3] is None or b[2] is None:
            out[i] = a[1]
            continue
        dt = b[0] - a[0]
        s = (x - a[0]) / dt
        h00, h10, h01, h11 = 2 * s ** 3 - 3 * s ** 2 + 1, s ** 3 - 2 * s ** 2 + s, -2 * s ** 3 + 3 * s ** 2, s ** 3 - s ** 2
        out[i] = h00 * a[1] + h10 * dt * a[3] + h01 * b[1] + h11 * dt * b[2]
    return out


def clip_names(d: Data) -> dict[tuple, str]:
    """AnimationClip key -> its name in scene.json, unique: a name several clips share (the timelines' recorded
    infinite clips are all called レコード済み (n)) gets "@<file>:<path id>"."""
    objs = {k: o for k, o in d.objs.items() if k[0] in CLIP_FILES and o.type.name == "AnimationClip"}
    count = collections.Counter(o.peek_name() for o in objs.values())
    return {k: (o.peek_name() if count[o.peek_name()] == 1 else f"{o.peek_name()}@{k[0]}:{k[1]}") for k, o in objs.items()}


class Clips:
    def __init__(self, d: Data, scene: Scene):
        self.d, self.scene = d, scene
        self.names = scene.clip_names
        # clip key -> Animators whose AnimatorController lists the clip (for clips no timeline track plays)
        self.ctrl_roots: dict[tuple, list[int]] = collections.defaultdict(list)
        for nid, go in enumerate(scene.go_obj):
            for c in d.components(go):
                if c.type.name == "Animator":
                    ctl = d.resolve(c, d.tt(c)["m_Controller"])
                    for cp in (d.tt(ctl).get("m_AnimationClips", []) if ctl is not None else []):
                        co = d.resolve(ctl, cp)
                        if co is not None and nid not in self.ctrl_roots[d.key(co)]:
                            self.ctrl_roots[d.key(co)].append(nid)
        self._guess: dict[int, dict[int, str]] = {}
        self.roots: dict[tuple, list[int]] = collections.defaultdict(list)  # clip key -> animator node ids
        self.users: dict[tuple, set] = collections.defaultdict(set)
        self.objs: dict[tuple, object] = {}
        self.unresolved: list[str] = []
        self.max_err = (0.0, None)
        self.steps = 0
        self.animators = [nid for nid, n in enumerate(scene.nodes) if "animator" in n]
        self._paths = {nid: {zlib.crc32(rel.encode()): (i, rel) for i, rel in scene.descendants(nid)} for nid in self.animators}
        for (f, p), o in d.objs.items():
            if f in CLIP_FILES and o.type.name == "AnimationClip":
                self.objs[(f, p)] = o

    def use(self, clip_obj, animator_node: int | None, timeline: str):
        k = self.d.key(clip_obj)
        self.objs[k] = clip_obj
        if animator_node is not None and animator_node not in self.roots[k]:
            self.roots[k].append(animator_node)
        self.users[k].add(timeline)

    def guess_missing(self, root: int, h: int) -> str | None:
        """A path hash no object under the root has: try every "<existing path>/<any node name>" (an object that was
        moved or renamed after the clip was made: Unity skips such a binding)."""
        if root not in self._guess:
            names = {n["name"] for n in self.scene.nodes}
            rels = [rel for _, rel in self.scene.descendants(root)]
            self._guess[root] = {zlib.crc32(c.encode()): c for r in rels for nm in names
                                 for c in ((r + "/" + nm) if r else nm,)}
        return self._guess[root].get(h)

    def pick_root(self, gb: list) -> int | None:
        """For a clip no track plays: the Animator under which most of its paths exist."""
        best, score = None, -1
        for nid in self.animators:
            s = sum(1 for b in gb if b["path"] in self._paths[nid])
            if s > score:
                best, score = nid, s
        return best

    def prop_name(self, clip_obj, b: dict, node: int | None, comp: int) -> tuple[str, str, str]:
        """(component label, property name, value type) of a generic binding's curve."""
        tid, attr = b["typeID"], b["attribute"]
        typ = "int" if b.get("isIntCurve") else "float"
        label = TYPE_NAMES.get(tid, f"type{tid}")
        if tid in (4, 224) and attr in TRANSFORM_PROPS:
            base, axes = TRANSFORM_PROPS[attr]
            return label, f"{base}.{axes[comp]}", "float"
        candidates: dict[int, str] = {}
        comp_obj = None
        if node is not None:
            go = self.scene.go_obj[node]
            for c in self.d.components(go):
                if tid == 1 and c.type.name == "GameObject":
                    comp_obj = c
                elif c.type.name == label and tid != 114:
                    comp_obj = c
                elif tid == 114 and c.type.name == "MonoBehaviour":
                    so = self.d.resolve(c, self.d.tt(c).get("m_Script"))
                    bs = self.d.resolve(clip_obj, b["script"]) if b["script"]["m_PathID"] else None
                    if so is not None and (bs is None or so.read().m_ClassName == bs.read().m_ClassName):
                        comp_obj = c
            if tid == 1:
                comp_obj = go
        if tid == 114 and comp_obj is not None:
            label = f"MonoBehaviour:{self.d.script(comp_obj)}"
        if b["customType"] == MATERIAL_BINDING:
            if comp_obj is not None:
                for m in self.d.tt(comp_obj).get("m_Materials", []):
                    mo = self.d.resolve(comp_obj, m)
                    if mo is None:
                        continue
                    sp = self.d.tt(mo)["m_SavedProperties"]
                    for n, _ in sp["m_Colors"] + sp["m_Floats"]:
                        candidates[zlib.crc32(n.encode()) & 0x0FFFFFFF] = n
            name = candidates.get(attr & 0x0FFFFFFF)
            c4 = attr >> 28
            if name is None:
                return label, f"attr#{attr}", typ
            return label, f"material.{name}" + (("." + "rgba"[c4 - 4]) if c4 >= 4 else ("." + "xyzw"[c4] if c4 else "")), typ
        if comp_obj is not None:
            for pth in leaf_paths(self.d.tt(comp_obj)):
                candidates[zlib.crc32(pth.encode())] = pth
        name = candidates.get(attr) or COMMON_PROPS.get(attr)
        if name is None:
            return label, f"attr#{attr}", typ
        if name in ("m_IsActive", "m_Enabled") or name.endswith(".enabled"):
            typ = "bool"
        return label, name, typ

    def export(self, k) -> dict:
        d, o = self.d, self.objs[k]
        ct = d.tt(o)
        mc = ct["m_MuscleClip"]
        data = mc["m_Clip"].get("data", mc["m_Clip"])
        sc, dc, cc = data["m_StreamedClip"], data["m_DenseClip"], data["m_ConstantClip"]
        start, stop = mc["m_StartTime"], mc["m_StopTime"]
        gb = ct["m_ClipBindingConstant"]["genericBindings"]
        roots, root_from = list(self.roots.get(k, [])), "track"
        if not roots and self.ctrl_roots.get(k):
            roots, root_from = list(self.ctrl_roots[k]), "controller"
        root = roots[0] if roots else self.pick_root(gb)
        if not roots:
            root_from = "guess"

        paths = self._paths.get(root, {})
        n_stream, n_dense, const = sc["curveCount"], dc["m_CurveCount"], list(cc["data"])
        if sc.get("discreteCurveCount", 0):
            # int / sprite-swap curves sit after the streamed floats (UA.decode_clip); the rows below would take the
            # wrong bindings, and no gacha clip had any (2026-12-25), so stop rather than write them wrong
            raise SystemExit(f"{ct['m_Name']}: {sc['discreteCurveCount']} streamed int curves, which this exporter doesn't handle yet")
        streamed = UA._streamed_keys(sc["data"])
        dense = None
        if n_dense:
            dense = np.asarray(dc["m_SampleArray"], dtype=np.float64).reshape(dc["m_FrameCount"], n_dense)
        # reference samples at 60 fps (UA.decode_clip) to check the keys against
        ts, ref, _ = UA.decode_clip(ct, fps=60.0)
        curves, row = [], 0
        for b in gb:
            nc = len(TRANSFORM_PROPS[b["attribute"]][1]) if b["typeID"] in (4, 224) and b["attribute"] in TRANSFORM_PROPS else 1
            hit = paths.get(b["path"])
            missing = None
            if hit:
                node, rel = hit
            else:
                missing = self.guess_missing(root, b["path"]) if root is not None else None
                node, rel = None, missing or f"#{b['path']}"
            for comp in range(nc):
                idx = row + comp
                label, prop, typ = self.prop_name(o, b, node, comp)
                if idx < n_stream:
                    storage = "streamed"
                    kt, co = streamed.get(idx, (np.array([start]), np.zeros((1, 4))))
                    keys, steps = hermite_keys(kt, co, start, stop)
                    self.steps += steps
                elif idx < n_stream + n_dense:
                    storage = "dense"
                    col = dense[:, idx - n_stream]
                    ft = dc["m_BeginTime"] + np.arange(dc["m_FrameCount"]) / dc["m_SampleRate"] - start
                    sl = np.diff(col) / np.diff(ft) if len(col) > 1 else np.zeros(0)
                    keys = [[r6(ft[i]), r6(col[i]), r6(sl[i - 1]) if i > 0 else 0.0, r6(sl[i]) if i < len(sl) else 0.0]
                            for i in range(len(col))]
                else:
                    storage = "constant"
                    keys = [[0.0, r6(const[idx - n_stream - n_dense]), 0.0, 0.0]]
                if typ in ("bool", "int"):
                    keys = [[kk[0], int(round(kk[1])), kk[2], kk[3]] for kk in keys]
                if storage != "constant":
                    err = float(np.max(np.abs(eval_keys(keys, ts - start) - ref[idx]))) if len(ts) else 0.0
                    if typ == "float" and err > self.max_err[0]:
                        self.max_err = (err, f"{ct['m_Name']} {rel} {prop}")
                if node is None or prop.startswith("attr#"):
                    why = " (no such object in the scene; the path is the hash's match)" if missing else ""
                    self.unresolved.append(f"{self.names.get(k, ct['m_Name'])}: {rel} {label}.{prop}{why}")
                cv = {"path": rel, "node": node, "component": label, "prop": prop, "type": typ, "storage": storage,
                      "keys": keys}
                if node is None:
                    cv["missing"] = True
                curves.append(cv)
            row += nc
        return {"file": k[0], "pathId": k[1], "length": r6(stop - start), "sampleRate": r6(ct["m_SampleRate"]),
                "loop": bool(mc.get("m_LoopTime")), "root": root, "roots": roots, "rootFrom": root_from,
                "usedBy": sorted(self.users.get(k, [])),
                "events": [{"time": r6(e["time"]), "function": e["functionName"], "data": e["data"],
                            "int": e["intParameter"], "float": r6(e["floatParameter"])} for e in ct.get("m_Events", [])],
                "curves": curves}


# ---------------------------------------------------------------------------
# Timelines
# ---------------------------------------------------------------------------

CLIP_KEYS = {"m_Start": "start", "m_Duration": "duration", "m_ClipIn": "clipIn", "m_TimeScale": "timeScale",
             "m_DisplayName": "displayName", "m_PreExtrapolationMode": "preExtrapolation",
             "m_PostExtrapolationMode": "postExtrapolation", "m_PreExtrapolationTime": "preExtrapolationTime",
             "m_PostExtrapolationTime": "postExtrapolationTime", "m_EaseInDuration": "easeIn",
             "m_EaseOutDuration": "easeOut", "m_BlendInDuration": "blendIn", "m_BlendOutDuration": "blendOut",
             "m_BlendInCurveMode": "blendInCurveMode", "m_BlendOutCurveMode": "blendOutCurveMode"}
TRACK_SKIP = MB_SKIP | {"m_Locked", "m_Muted", "m_CustomPlayableFullTypename", "m_Curves", "m_Parent", "m_Children",
                        "m_Clips", "m_Markers", "m_Version", "m_AnimClip"}


class Timelines:
    def __init__(self, d: Data, scene: Scene, clips: Clips):
        self.d, self.scene, self.clips = d, scene, clips
        self.directors: dict[tuple, object] = {}  # timeline key -> director in the scene
        for (f, p), o in d.objs.items():
            if f == SCENE and o.type.name == "PlayableDirector":
                ta = d.resolve(o, d.tt(o)["m_PlayableAsset"])
                if ta is not None:
                    self.directors.setdefault(d.key(ta), o)
        self.unresolved: list[str] = []

    def assets(self) -> list:
        out = []
        for (f, p), o in sorted(self.d.objs.items(), key=lambda kv: kv[0]):
            if f in CLIP_FILES and o.type.name == "MonoBehaviour" and self.d.script(o) in TIMELINE_CLASSES:
                if (f, p) in self.directors or self.d.name(o) in UNUSED_TIMELINES:
                    out.append(o)
        return out

    def export(self, ta) -> tuple[str, dict]:
        d = self.d
        t = d.tt(ta)
        name = t["m_Name"]
        director = self.directors.get(d.key(ta))
        self.binds, self.exposed = {}, {}
        dnode = None
        if director is not None:
            dt = d.tt(director)
            dnode = self.scene.comp_node.get(d.key(director))
            for b in dt.get("m_SceneBindings", []):
                k, v = d.resolve(director, b["key"]), d.resolve(director, b["value"])
                if k is not None:
                    self.binds[d.key(k)] = v
            for k, v in dt.get("m_ExposedReferences", {}).get("m_References", []):
                self.exposed[int(k)] = d.resolve(director, v)
        out = {"file": d.fname(ta), "class": d.script(ta), "unused": name in UNUSED_TIMELINES,
               "frameRate": r6(t.get("m_EditorSettings", {}).get("m_Framerate", 60)),
               "durationMode": t.get("m_DurationMode"), "fixedDuration": r6(t.get("m_FixedDuration", 0)),
               "director": dnode, "groups": [], "tracks": []}
        if director is not None:
            dt = d.tt(director)
            out.update({"playOnAwake": bool(dt["m_InitialState"]), "wrapMode": dt["m_WrapMode"],
                        "updateMode": dt["m_DirectorUpdateMode"]})
        self.name = name
        for tp in t.get("m_Tracks", []):
            tr = d.resolve(ta, tp)
            if tr is not None:
                self.track(tr, out, None, None, False)
        mt = d.resolve(ta, t.get("m_MarkerTrack"))
        out["markers"] = self.markers(mt) if mt is not None else []
        ends, gends = [], collections.defaultdict(float)
        for tr in out["tracks"]:
            e = max([c["start"] + c["duration"] for c in tr["clips"]] + [m["time"] for m in tr["markers"]] + [0.0])
            gends[tr["group"] or ""] = max(gends[tr["group"] or ""], e)
            if not tr["muted"] and not tr.get("_groupMuted"):
                ends.append(e)
            tr.pop("_groupMuted", None)
        out["duration"] = r6(max(ends + [m["time"] for m in out["markers"]] + [0.0]))
        out["groupEnd"] = {k: r6(v) for k, v in gends.items()}
        return name, out

    def resolve_value(self, src, v):
        if isinstance(v, dict) and "exposedName" in v:
            pid = v["exposedName"]
            pid = pid.get("id") if isinstance(pid, dict) else pid
            o = self.exposed.get(int(pid)) if pid is not None else None
            if o is None:
                o = self.d.resolve(src, v.get("defaultValue"))
            if o is None:
                return {"node": None, "exposedName": pid}
            k = self.d.key(o)
            nid = self.scene.go_id.get(k, self.scene.comp_node.get(k))
            if nid is None:
                self.unresolved.append(f"{self.name}: exposed reference {pid} -> {o.type.name}")
            return {"node": nid, "exposedName": pid}
        if isinstance(v, dict) and set(v) == {"m_FileID", "m_PathID"}:
            return self.scene.ref(src, v)
        if isinstance(v, dict):
            return {k: self.resolve_value(src, x) for k, x in v.items() if k not in MB_SKIP}
        if isinstance(v, list):
            return [self.resolve_value(src, x) for x in v]
        if isinstance(v, float):
            return r6(v) if math.isfinite(v) else None
        return v

    def markers(self, tr) -> list:
        d = self.d
        out = []
        for mp in d.tt(tr).get("m_Markers", {}).get("m_Objects", []):
            m = d.resolve(tr, mp)
            if m is None:
                continue
            mt = d.tt(m)
            out.append({"time": r6(mt["m_Time"]), "type": d.script(m),
                        "fields": {k: self.resolve_value(m, v) for k, v in mt.items() if k not in MB_SKIP and k != "m_Time"}})
        return sorted(out, key=lambda x: x["time"])

    def track(self, tr, out: dict, group: str | None, parent: int | None, group_muted: bool):
        d = self.d
        t = d.tt(tr)
        cls = d.script(tr)
        if "__error__" in t or cls is None:
            out["tracks"].append({"name": d.name(tr), "type": None, "group": group, "parent": parent, "muted": True,
                                  "binding": None, "fields": {"note": "MonoScript with an empty class name (the open "
                                  "generic GetCardSequenceTrack): no serialized fields, ignored by Unity"},
                                  "clips": [], "markers": []})
            return
        if cls == "GroupTrack":
            out["groups"].append({"name": t["m_Name"], "muted": bool(t["m_Muted"]), "parent": group})
            for ch in t.get("m_Children", []):
                co = d.resolve(tr, ch)
                if co is not None:
                    self.track(co, out, t["m_Name"], None, group_muted or bool(t["m_Muted"]))
            return
        b = self.binds.get(d.key(tr))
        bnode, bcomp = None, None
        if b is not None:
            k = d.key(b)
            bnode = self.scene.go_id.get(k, self.scene.comp_node.get(k))
            bcomp = b.type.name if b.type.name != "MonoBehaviour" else f"MonoBehaviour:{d.script(b)}"
        fields = {k: self.resolve_value(tr, v) for k, v in t.items() if k not in TRACK_SKIP}
        if t.get("m_InfiniteClip", {}).get("m_PathID"):
            co = d.resolve(tr, t["m_InfiniteClip"])
            if co is not None:
                self.clips.use(co, bnode if bcomp == "Animator" else None, self.name)
        if t.get("m_AnimClip", {}).get("m_PathID"):  # the track's own animated parameters
            co = d.resolve(tr, t["m_AnimClip"])
            if co is not None:
                fields["trackCurves"] = self.clips.names.get(d.key(co), co.peek_name())
        idx = len(out["tracks"])
        rec = {"name": t["m_Name"], "type": cls, "group": group, "parent": parent, "muted": bool(t["m_Muted"]),
               "binding": bnode, "bindingComponent": bcomp, "fields": fields, "clips": [], "markers": self.markers(tr),
               "_groupMuted": group_muted}
        out["tracks"].append(rec)
        for c in t.get("m_Clips", []):
            a = d.resolve(tr, c.get("m_Asset"))
            cd = {v: ((r6(c[k]) if math.isfinite(c[k]) else None) if isinstance(c.get(k), float) else c.get(k))
                  for k, v in CLIP_KEYS.items()}
            if a is None:
                cd.update({"asset": None, "fields": {}})
            else:
                at = d.tt(a)
                acls = d.script(a)
                cd["fields"] = {k: self.resolve_value(a, v) for k, v in at.items() if k not in MB_SKIP}
                cd["asset"] = acls
                if acls == "AnimationPlayableAsset":
                    co = d.resolve(a, at.get("m_Clip"))
                    if co is not None:
                        cd["asset"] = self.clips.names.get(d.key(co), co.peek_name())
                        self.clips.use(co, bnode if bcomp == "Animator" else None, self.name)
            if c.get("m_AnimationCurves", {}).get("m_PathID"):
                co = d.resolve(tr, c["m_AnimationCurves"])
                cd["clipCurves"] = self.clips.names.get(d.key(co), co.peek_name()) if co is not None else None
            rec["clips"].append(cd)
        rec["clips"].sort(key=lambda x: x["start"])
        for ch in t.get("m_Children", []):
            co = d.resolve(tr, ch)
            if co is not None:
                self.track(co, out, group, idx, group_muted)


# ---------------------------------------------------------------------------
# Particles
# ---------------------------------------------------------------------------


class PidMap(dict):
    """export_live_effects.system() looks meshes up by path id alone; this holds the ones one system points at."""


def particle(d: Data, scene: Scene, mats: Materials, ps, meshes: dict) -> dict:
    nid = scene.comp_node[d.key(ps)]
    go = scene.go_obj[nid]
    r = next((c for c in d.components(go) if c.type.name == "ParticleSystemRenderer"), None)
    pt, rt = d.tt(ps), d.tt(r)
    pids = PidMap()
    for ptr in (rt.get("m_Mesh"), pt["ShapeModule"].get("m_Mesh"), pt["ShapeModule"].get("m_MeshRenderer")):
        o = d.resolve(r, ptr) if ptr is rt.get("m_Mesh") else d.resolve(ps, ptr)
        if o is not None:
            pids[ptr["m_PathID"]] = o
    textures: dict = {}
    s = LE.system(scene, nid, ps, r, None, textures, meshes, pids)
    mat = mats.describe(r, (rt.get("m_Materials") or [None])[0], want_tex=True)
    if mat is None or not (mat["shader"] or "").startswith("Universal Render Pipeline/Particles"):
        # system()'s material checks are for URP Particles/Unlit; the Mobile/Particles shaders have none of those
        # switches (their stray _Surface etc. are leftovers from an earlier shader)
        LE_MAT = ("_ALPHAPREMULTIPLY_ON", "_ALPHAMODULATE_ON", "opaque surface")
        s["unported"] = [u for u in s.get("unported", []) if not u.startswith(LE_MAT[:2]) and u != LE_MAT[2]
                         and not u.startswith("_ColorMode")]
        if not s["unported"]:
            s.pop("unported")
    if mat is not None:
        base = mat["colors"].get("_BaseColor") if mat["shader"] and mat["shader"].startswith("Universal") else None
        s["material"] = {"name": mat["name"], "shader": mat["shader"], "tex": mat["tex"], "st": mat["st"],
                         "emissionTex": None, "base": base or [1.0, 1.0, 1.0, 1.0], "emission": None,
                         "src": mat["src"], "dst": mat["dst"],
                         "cutoff": r6(mat["floats"].get("_Cutoff", 0.5)) if "_ALPHATEST_ON" in mat["keywords"] else None,
                         "cull": mat["cull"], "blend": mat["blend"],
                         "props": {"colors": mat["colors"], "floats": mat["floats"], "keywords": mat["keywords"]}}
    else:
        s["material"] = None
    raw = {k: m for k, m in pt.items() if isinstance(m, dict) and m.get("enabled") in (1, True) and k not in LE.PORTED}
    if raw:
        s["raw"] = scene.fields(ps, raw)
    layer = scene.layer_by_id.get(rt.get("m_SortingLayerID", 0), {})
    s.update({"node": nid, "playOnAwake": bool(pt.get("playOnAwake")), "autoRandomSeed": bool(pt.get("autoRandomSeed")),
              "randomSeed": pt.get("randomSeed"), "useUnscaledTime": bool(pt.get("useUnscaledTime")),
              "simulationSpeed": r6(pt.get("simulationSpeed", 1)), "emitterVelocityMode": pt.get("emitterVelocityMode"),
              "stopAction": pt.get("stopAction"), "cullingMode": pt.get("cullingMode"),
              "ringBufferMode": pt.get("ringBufferMode"), "rendererEnabled": bool(rt.get("m_Enabled")),
              "sorting": {"layer": layer.get("name"), "layerValue": layer.get("value"), "order": rt.get("m_SortingOrder"),
                          "fudge": r6(rt.get("m_SortingFudge", 0)), "sortMode": rt.get("m_SortMode"),
                          "maskInteraction": rt.get("m_MaskInteraction", 0)}})
    s["renderer"].update({"pivot": v3(rt.get("m_Pivot", {"x": 0, "y": 0, "z": 0})),
                          "flip": v3(rt.get("m_Flip", {"x": 0, "y": 0, "z": 0})),
                          "minSize": r6(rt.get("m_MinParticleSize", 0)), "allowRoll": bool(rt.get("m_AllowRoll", 1))})
    return s


# ---------------------------------------------------------------------------
# Output
# ---------------------------------------------------------------------------


def webp(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, "WEBP", lossless=True, method=6)
    return buf.getvalue()


def export_sprite(so) -> tuple[bytes, dict]:
    sp = so.read()
    img = sp.image
    w, h = round(sp.m_Rect.width), round(sp.m_Rect.height)
    if img.size != (w, h):  # pad a tightly packed sprite back to its rect (export_gacha_ui.py)
        off = sp.m_RD.textureRectOffset
        full = Image.new("RGBA", (w, h))
        full.paste(img, (round(off.x), h - img.height - round(off.y)))
        img = full
    b = sp.m_Border
    return webp(img), {"w": w, "h": h, "pivot": [r6(sp.m_Pivot.x), r6(sp.m_Pivot.y)], "ppu": r6(sp.m_PixelsToUnits),
                       "border": [r6(b.x), r6(b.y), r6(b.z), r6(b.w)]}


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--apk", type=Path, default=DEFAULT_APK, help="the 5.1.0 client APK")
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT)
    a = ap.parse_args()
    d = Data(a.apk)
    mats = Materials(d)
    scene = Scene(d, mats, clip_names(d))
    clips = Clips(d, scene)
    tls = Timelines(d, scene, clips)
    timelines = dict(tls.export(ta) for ta in tls.assets())
    clip_out = {}
    for k in sorted(clips.objs, key=lambda k: (k[0], clips.names[k])):
        clip_out[clips.names[k]] = clips.export(k)

    # particles
    meshes: dict = {}
    systems = {}
    for (f, p), o in sorted(d.objs.items(), key=lambda kv: kv[0]):
        if f == SCENE and o.type.name == "ParticleSystem" and d.key(o) in scene.comp_node:
            systems[str(p)] = particle(d, scene, mats, o, meshes)

    # camera
    cam_node = next(n for n in scene.nodes if "camera" in n)
    cam = cam_node["camera"]
    vis_h = 2 * abs(cam_node["pos"][2]) * math.tan(math.radians(cam["fov"] / 2))
    camera = {"path": cam_node["path"], "node": cam_node["id"], "orthographic": cam["orthographic"], "fov": cam["fov"],
              "size": cam["size"], "pos": cam_node["pos"], "euler": cam_node["euler"], "near": cam["near"],
              "far": cam["far"], "clearFlags": cam["clearFlags"], "background": cam["background"],
              "aspect_note": (f"perspective, vertical fov {cam['fov']:g} deg (Unity keeps the vertical fov at any aspect); "
                              f"at the z=0 plane {abs(cam_node['pos'][2]):g} units away the view is {vis_h:.4f} units "
                              f"high (the card sprites are 10.8 x 19.2 units: 1080 x 1920 px at 100 ppu); the Canvas "
                              f"is Screen Space - Camera with a CanvasScaler (1080 x 1920, match "
                              f"{next((n['canvas']['scaler'] or {}).get('matchWidthOrHeight') for n in scene.nodes if n['name'] == 'Canvas' and n['parent'] == -1)})")}

    # sprites
    out = a.out
    (out / "sprites").mkdir(parents=True, exist_ok=True)
    (out / "textures").mkdir(parents=True, exist_ok=True)
    sprites, total = {}, 0
    for k, so in sorted(scene.sprite_refs.items(), key=lambda kv: kv[1].peek_name()):
        name = so.peek_name()
        data, meta = export_sprite(so)
        if name in sprites:
            name = f"{name}@{k[0]}_{k[1]}"
        (out / "sprites" / f"{name}.webp").write_bytes(data)
        sprites[name] = {"file": f"sprites/{name}.webp", **meta}
        total += len(data)
    tex_index = {}
    for name, to in sorted(mats.textures.items()):
        data = webp(to.read().image)
        (out / "textures" / f"{name}.webp").write_bytes(data)
        tex_index[name] = f"textures/{name}.webp"
        total += len(data)

    unresolved = {"clipBindings": clips.unresolved, "timelineReferences": tls.unresolved,
                  "sprites": scene.unresolved_sprites,
                  "clipsWithoutRoot": [n for n, c in clip_out.items() if c["root"] is None]}
    scene_json = {"format": "gacha-anim/1",
                  "source": {"apk": a.apk.name, "scene": f"{SCENE} (GetCardAnimation)", "unity": UNITY},
                  "fps": 60, "camera": camera, "sortingLayers": scene.sorting_layers, "nodes": scene.nodes,
                  "sprites": sprites, "clips": clip_out, "timelines": timelines, "unresolved": unresolved}
    sj = json.dumps(scene_json, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    (out / "scene.json").write_text(sj)
    pj = json.dumps({"systems": systems, "textures": tex_index, "meshes": meshes}, ensure_ascii=False,
                    separators=(",", ":"), allow_nan=False)
    (out / "particles.json").write_text(pj)

    # ---- checks
    print(f"nodes {len(scene.nodes)}, sprites {len(sprites)}, clips {len(clip_out)} "
          f"({sum(len(c['curves']) for c in clip_out.values())} curves), timelines {len(timelines)}, "
          f"particle systems {len(systems)}, particle textures {len(tex_index)}, meshes {len(meshes)}")
    print(f"max key error vs the stored curves at 60 fps: {clips.max_err[0]:.2e} ({clips.max_err[1]}); stepped keys {clips.steps}")
    print(f"unresolved clip curves: {len(clips.unresolved)}")
    for u in clips.unresolved[:40]:
        print("   ", u)
    if PHASE0_CLIPS.exists():
        ref = {(c["file"], c["pid"]): c["length"] for c in json.loads(PHASE0_CLIPS.read_text())}
        mism = [(n, c["length"], ref.get((c["file"], c["pathId"]))) for n, c in clip_out.items()
                if ref.get((c["file"], c["pathId"])) is None or abs(ref[(c["file"], c["pathId"])] - c["length"]) > 1e-4]
        print(f"clip lengths vs phase0 animation_clips.json: {len(ref)} there, {len(clip_out)} here, mismatches {mism or 'none'}")
    for name in ("pack_open",):
        c = clip_out.get(name)
        if not c:
            continue
        print(f"{name}: length {c['length']}, root {scene.nodes[c['root']]['path']}, {len(c['curves'])} curves; samples:")
        for cv in c["curves"]:
            if cv["storage"] != "streamed" or cv["type"] != "float":
                continue
            vals = eval_keys(cv["keys"], np.array([0.0, 0.5, 1.0, 1.5, c["length"]]))
            if np.ptp(vals) > 1e-3:
                print(f"    {cv['path']} {cv['prop']} @0/0.5/1/1.5/end: {[round(float(v), 4) for v in vals]}")
    unported = collections.Counter(u for s in systems.values() for u in s.get("unported", []))
    no_tex = [s["path"] for s in systems.values() if s["rendererEnabled"] and (not s["material"] or not s["material"]["tex"])]
    no_tex_roots = collections.Counter("/".join(x for x in p.split("/") if not x.startswith("card_set_") or x == "card_set_root")
                                       .split("/GachaRankUpEffect")[0] for p in no_tex)
    sizes = {p.name: p.stat().st_size for p in (out / "scene.json", out / "particles.json")}
    total += sum(sizes.values())
    print(f"unported particle modules/features: {dict(unported)}; enabled renderers without a material: {len(no_tex)}; "
          f"unresolved sprite references: {scene.unresolved_sprites or 'none'}")
    print(f"sizes: scene.json {sizes['scene.json'] / 1e6:.2f} MB, particles.json {sizes['particles.json'] / 1e6:.2f} MB, "
          f"total {total / 1e6:.2f} MB -> {out}")

    readme = [
        "Gacha pull animation (#156): the APK's level51 \"GetCardAnimation\" scene, exported by scripts/export_gacha_anim.py",
        "(format and field meanings in that script's docstring). Source: " + a.apk.name + ".",
        "",
        f"nodes {len(scene.nodes)} (roots: " + ", ".join(n["name"] for n in scene.nodes if n["parent"] == -1) + ")",
        f"sprites {len(sprites)} (sprites/), particle textures {len(tex_index)} (textures/), particle meshes {len(meshes)}",
        f"clips {len(clip_out)}, curves {sum(len(c['curves']) for c in clip_out.values())}; timelines {len(timelines)}: "
        + ", ".join(f"{n} ({t['duration']:g} s{', unused' if t['unused'] else ''})" for n, t in timelines.items()),
        f"particle systems {len(systems)}",
        f"key reconstruction: max error {clips.max_err[0]:.2e} against the stored curves sampled at 60 fps; {clips.steps} stepped keys",
        f"sizes: scene.json {sizes['scene.json'] / 1e6:.2f} MB, particles.json {sizes['particles.json'] / 1e6:.2f} MB, total {total / 1e6:.2f} MB",
        "",
        "Unresolved:",
        f"  clip curves whose path or property didn't resolve: {len(clips.unresolved)}",
        *[f"    {u}" for u in clips.unresolved],
        f"  clips with no Animator root: {unresolved['clipsWithoutRoot'] or 'none'}",
        f"  timeline references: {tls.unresolved or 'none'}",
        f"  sprite references: {scene.unresolved_sprites or 'none'}",
        f"  particle modules/features particles.ts doesn't port (raw type trees in each system's \"raw\"): {dict(unported)}",
        f"  enabled particle renderers with no material (Unity draws nothing for them): {len(no_tex)}, under "
        + ", ".join(f"{k} ({n})" for k, n in no_tex_roots.items()) + " (card_set_NN folded)",
        "",
        "Notes:",
        "  - phase0's unresolved property hashes: SpriteRenderer 1303350129/1571785585/1840221041/2108656497 are",
        "    material._Color.r/g/b/a (card_cut2_bg_sprite, in card_open_UR/LR); ParticleSystem 3063797154 is",
        "    InitialModule.startLifetime.scalar (effect_set_to_open_card_particle_01..04).",
        "  - The camera is perspective (fov 60 at z -15), not orthographic: scene.json camera.orthographic is false.",
        "  - FadeOutEffect's SpriteRenderer has no sprite and PackAnimationPlayer._fadeSprite is null, so FadeScreen",
        "    and its m_Color curves change a renderer that draws nothing.",
        "  - Some markers sit on tracks other than the marker tracks (e.g. PlaySeMaker se_gacha_start_0002 on the pack's",
        "    \"Activation Track (1)\", bound to FadeOutEffect). Unity routes a track's markers to INotificationReceivers",
        "    on the track's bound object, which FadeOutEffect lacks: check in Unity whether that SE plays at all.",
        "  - Muted groups/tracks are as stored; the code re-mutes the groups per pull (Single/Multi by card count,",
        "    R/SR/UR/LR/DR by rarity), so \"duration\" is only the stored state's.",
        "",
        "Not in here: downloaded art the code sets at run time (pack art + 19 turn frames, card art, unit logos, UR",
        "backgrounds, UR movies), audio, TMP font atlases. See .inspect-tmp/gacha156/phase0/notes_animation.md for how",
        "the game's code plays the timelines (group muting by card count/rarity, tap waits, skips, markers).",
    ]
    (out / "README.txt").write_text("\n".join(readme) + "\n")


if __name__ == "__main__":
    main()
