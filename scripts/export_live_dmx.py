#!/usr/bin/env python3
"""Export the venue's moving lights (the game's Inspix.Dmx lighting console) for the choreo viewer.

The venue scene (3d_stage_<n>) holds one Inspix.Dmx.Fixture per light (fixtureId, the default value
and range of every FixtureProperty, the gobo/beam texture lists) and a BasePropertySetter that turns
property values into transforms and material values: FixturePropertySetter for the moving heads
(pan/tilt transforms, a BeamCylinder cone and a BeamDecal floor projection) and the Densyoku string
lights (their mesh's _BaseColor), CompoundFixturePropertySetter = FixturePropertySetter + a
VolumetricLightBeam variant, whose own transforms take the pan/tilt. Each segment's 3d_timeline plays cues on them through
FixtureSequenceTracks (sub-timelines FixtureSequence and ManualFixtureSequence): each clip names a
FixtureCue (1-based, in GetComponentsInChildren order under the track's bound GameObject) whose
value layer sets property values and whose effect layer runs waveform effects (Form curves from the
game's XmlExportedFormData, a Resources asset in the APK's data.unity3d). See src/live/dmx.ts and
CLAUDE.md ("Live venue and its lighting") for how the game plays them.

Writes, under <live dir>:
  dmx.json                 {"format": "live-dmx/1", "stage", "forms", "fixtures", "textures",
                            "textures3d": {name: [w, h, d, wrap, channels]} (the .bin ones, when any),
                            "ignoreDecal": {"pids", "paths"} (layer-25 renderers the pools skip),
                            "timelines": {name: "dmx/<name>.json" | null (no fixture sequences); a timeline
                                          not in the dump is left out (the viewer plays the fallback)},
                            "standIns": {name: source timeline} (--stand-in-stages, when used),
                            "fallback": timeline whose cues segments without their own play (--fallback),
                            "vlbNoise": "dmx/vlb_noise3d.bin" (VLB's 64³ 8-bit noise, when a fixture has a VLB)}
  dmx/<timeline>.json      {"tracks": [{"name", "start", "end", "clips": [...], "cues": [...]}],
                            "lookAts": [{"name", "fixture", "node", "cache", "clips": [...]}] (if any),
                            "vlb": [{"fixtures": [ids], "clips": [[start, end, data]]}] (if any, see vlb_track),
                            "rootBoost": [{"fixtures": [ids], "clips": [[start, end, mixIn, mixOut, power, range,
                                           atten]]}] (if any, see root_boost_track),
                            "activations": [{"name", "fixture", "parts", "clips": [[start, end]]}] (if any, see
                                            activation_track),
                            "materials": [{"name", "fixture", "clips": [{"start", "end", "post", "floats"}]}] (if any,
                                          see material_track)}
  dmx/<texture>.webp       gobo and beam textures, the Densyoku shader's noise texture (lossless; PNG before 2026-12-21)
  dmx/<texture>.bin        3D textures (the lasers' noise), listed in "textures3d"

Fixture entries: {"id", "path", "kind": "beam" | "color" | "laser" | "other", "ranges": {prop: [value, min,
length]} (RangedFloat: normalized value), "color": [r, g, b, a], "beamBaseMapFactor", "expAtten",
"minimumDim", "alwaysShowBeam", "pan"/"tilt": [node pid, axis], "beam"/"gobo": transform node pid,
"beamRenderer"/"goboRenderer": renderer node pid, "tex": {list: [texture names]}, "vlb": bool,
"flare": {"node", "offset", "scaleOffset", "minLimit", "tex"} (the moving head's lens flare, see flares()),
"vlbBeam": {"parent", "matrix", "hide", "minimumDim", ...} (its VolumetricLightBeam variant, see vlb_beam()),
"beamMaterial"/"goboMaterial": {"shader", "floats", "colors", "textures": {slot: [name, scale x, scale
y, offset x, offset y]}}}. kind "beam" = BeamCylinder cone + BeamDecal pool, "color" = a Densyoku
mesh whose _BaseColor the setter drives, "laser" = a laser fan (Noriben/noribenLaserLightSc on a 50 m
quad), "other" = anything else (not drawn). Node pids are Transform path ids (the stage GLB's node
extras.pid). Unity space; the viewer converts.

Clip entries: [start, end, clipIn, timeScale, mixIn, mixOut, cue, speedScale, syncEffectTime,
fadePosition, fadeColor, fadeFocus, individualFade, individualDelay] with start/end in seconds from
the segment start (the sub-timeline's ControlTrack offset applied, clipped to its window), mixIn/mixOut
the blend (or ease) durations Timeline uses for the clip's weight. Cue entries: {"name", "beam",
"gobo", "values": {fixtureId: [[prop, value], ...]}, "effects": {fixtureId: [[prop, form, subform,
speed, direction, low, high, phase, width, flipWing, shots], ...]}}.

Look-at entries (Inspix.Timeline.LightLookAtTrack, which turns a light onto members while its clips
play; src/live/lightLookAt.ts): "fixture" its fixtureId, "node" the bound setter's Transform pid (the
light's aim is worked out in its frame), "cache" whether the setter is a FixturePropertySetter (see
look_at_targets), and clips {"start", "end", "mixIn", "mixOut", "follow", "zeroHeight", "smooth",
"points": [[characterId, HumanBodyBones, weight], ...]} in the track's own order.

Usage (main checkout's uv environment):
  uv run python -I scripts/export_live_dmx.py public/assets/live/fes-20260330 \
      [--forms .inspect-tmp/llll-alfa/dl/<client>.apk | data.unity3d]
The dump and the APK are untrusted input: always run with `python -I`.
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

sys.path.insert(0, str(Path(__file__).resolve().parent))  # python -I leaves the script dir off sys.path
import UnityPy  # noqa: E402

import unity_assets as UA  # noqa: E402
from unity_gltf import load_closure, trs_mat  # noqa: E402
from export_live_lighting import STAND_IN_HELP, TimelineReader, stand_in, stand_in_stages  # noqa: E402
from export_live_timed import gltf_matrix  # noqa: E402
from glb_webp_textures import save_webp  # noqa: E402  (the textures as lossless WebP: the same pixels as PNG, 36% smaller)

# FixtureProperty -> Fixture field (RangedFloat), as Fixture.GetDefaultProperty (RVA 0x4FAF478) reads them
PROPERTY_FIELDS = {
    101: "dim", 201: "pan", 202: "tilt", 203: "roll",
    401: "beamZoom", 402: "beamRange", 403: "sourceDiameterWS", 404: "shaperX", 405: "shaperY",
    501: "beamBaseTexture", 502: "strobeSwitch", 503: "strobeSpeed", 504: "beamRotateSpeed",
    505: "beamFresnel", 506: "beamZoomAtten", 507: "beamRangeAtten", 508: "beamMesh",
    509: "rootBoostPower", 510: "rootBoostRange", 511: "rootBoostAttenPower",
    601: "goboBaseTexture", 602: "goboZoom", 603: "goboRangeMin", 604: "goboRangeMax",
    605: "goboAttenuation", 606: "goboBaseMapFactor", 607: "goboAlphaCoefficient", 608: "gobo1BaseTexture",
}
TEXTURE_LISTS = ("beamTextures", "goboTextures", "gobo1Textures", "gobo1BeamTextures")
EXTRA_RANGES = ("gobo1BeamBaseTexture", "gobo1BeamMesh")
BLEND_MODE_MAX = 10.0  # UnityEngine.Rendering.BlendMode.OneMinusSrcAlpha


def r5(x: float) -> float:
    x = float(x)
    if not math.isfinite(x):
        return 0.0
    return float(f"{x:.6g}")


def ranged(rf: dict) -> list[float]:
    return [r5(rf["value"]), r5(rf["min"]), r5(rf["length"])]


def find_main(here: Path) -> Path:
    for p in [here.parent, *here.parents]:
        if (p / ".inspect-tmp" / "ios_index.jsonl").exists():
            return p
    raise SystemExit("no .inspect-tmp/ios_index.jsonl in this checkout or its parents")


# ---------------------------------------------------------------------------------------------
# Forms (Inspix.XmlExportedForms: Form[] forms; Form {List<SubForm> subForms; int index; string
# name}; SubForm {AnimationCurve curve; int index}). Script MonoBehaviours in the APK's
# resources.assets have no type trees, so the fields are read in dump.cs order.
# ---------------------------------------------------------------------------------------------
class Reader:
    def __init__(self, raw: bytes):
        self.raw, self.p = raw, 0

    def i32(self) -> int:
        v = int.from_bytes(self.raw[self.p:self.p + 4], "little", signed=True)
        self.p += 4
        return v

    def i64(self) -> int:
        v = int.from_bytes(self.raw[self.p:self.p + 8], "little", signed=True)
        self.p += 8
        return v

    def f32(self) -> float:
        import struct
        v = struct.unpack_from("<f", self.raw, self.p)[0]
        self.p += 4
        return v

    def align(self):
        self.p = (self.p + 3) & ~3

    def string(self) -> str:
        n = self.i32()
        s = self.raw[self.p:self.p + n].decode("utf8")
        self.p += n
        self.align()
        return s


def apk_env(path: Path):
    """The client's built-in data (data.unity3d), from the APK or the file itself."""
    if path.suffix == ".apk":
        with zipfile.ZipFile(path) as z:
            return UnityPy.load(z.read("assets/bin/Data/data.unity3d"))
    return UnityPy.load(str(path))


# Texture3D's m_Format is a GraphicsFormat: the plain 8-bit ones and the LDR ASTC blocks (sRGB/UNorm pairs)
GF_PLAIN = {1: 1, 5: 1, 4: 4, 8: 4}  # R8_SRGB, R8_UNorm, R8G8B8A8_SRGB, R8G8B8A8_UNorm: bytes a texel
GF_ASTC = {129 + 2 * i + k: b for i, b in enumerate((4, 5, 6, 8, 10, 12)) for k in (0, 1)}  # 129..140


def decode_texture3d(t) -> tuple[bytes, list[int]] | None:
    """A Texture3D's top mip as 8-bit texels (x fastest, then y, then z) and [width, height, depth, wrap mode
    (Unity's TextureWrapMode: 0 Repeat, 1 Clamp, 2 Mirror, 3 MirrorOnce), channels]: one channel when the
    texture is grey and opaque (R = G = B, A = 255), else RGBA. None for a format not handled. The one in the
    dump: the lasers' Laser3Dtex2510, 64³ in ASTC 6×6 (GraphicsFormat 134), grey, so 256 KB as one channel."""
    import texture2ddecoder
    tt = t.read_typetree()
    w, h, d, fmt = tt["m_Width"], tt["m_Height"], tt["m_Depth"], tt["m_Format"]
    wrap = tt.get("m_TextureSettings", {}).get("m_WrapU", 0)
    raw = bytes(tt["image data"])  # mip 0's slices first, then the smaller mips
    if fmt in GF_PLAIN:
        n = w * h * d * GF_PLAIN[fmt]
        if len(raw) < n:
            return None
        px = np.frombuffer(raw[:n], np.uint8).reshape(-1, GF_PLAIN[fmt])
        if px.shape[1] == 1:
            return px.tobytes(), [w, h, d, wrap, 1]
    elif fmt in GF_ASTC:
        b = GF_ASTC[fmt]
        per = ((w + b - 1) // b) * ((h + b - 1) // b) * 16
        if len(raw) < per * d:
            return None
        bgra = b"".join(texture2ddecoder.decode_astc(raw[z * per:(z + 1) * per], w, h, b, b) for z in range(d))
        # rows in data order: Unity's start at v = 0, as a WebGL texture's do
        px = np.frombuffer(bgra, np.uint8).reshape(-1, 4)[:, [2, 1, 0, 3]]
    else:
        return None
    if (px[:, 0] == px[:, 1]).all() and (px[:, 0] == px[:, 2]).all() and (px[:, 3] == 255).all():
        return px[:, 0].tobytes(), [w, h, d, wrap, 1]
    return np.ascontiguousarray(px).tobytes(), [w, h, d, wrap, 4]


def load_vlb_noise(env) -> bytes:
    """VLB's 3D noise (VLB.Config.noiseTexture3D, Resources VLBConfigOverride in resources.assets):
    Noise3D_64x64x64, 64³ single-byte texels (x fastest, then y, then z), which the beam shader samples as
    alpha (VLB_NOISE_3D)."""
    for o in env.objects:
        if o.type.name == "Texture3D":
            t = o.read_typetree()
            if t["m_Name"] == "Noise3D_64x64x64":
                data = bytes(t["image data"])
                if (t["m_Width"], t["m_Height"], t["m_Depth"], len(data)) != (64, 64, 64, 64 ** 3):
                    raise SystemExit(f"Noise3D_64x64x64: unexpected layout {t['m_Format']} {len(data)} B")
                return data
    raise SystemExit("no Noise3D_64x64x64 in the client data")


def load_forms(env) -> dict:
    rm = next(o for o in env.objects if o.type.name == "ResourceManager").read_typetree()
    pptr = dict(rm["m_Container"]).get("scriptableobjects/xmlexporteddata/xmlexportedformdata")
    if pptr is None:
        raise SystemExit("no XmlExportedFormData resource in the client data")
    obj = next(o for o in env.objects if o.path_id == pptr["m_PathID"] and o.type.name == "MonoBehaviour")
    rd = Reader(obj.get_raw_data())
    rd.i32(), rd.i64()            # m_GameObject
    rd.p += 1
    rd.align()                    # m_Enabled
    rd.i32(), rd.i64()            # m_Script
    rd.string()                   # m_Name
    forms = {}
    for _ in range(rd.i32()):
        subs = {}
        for _ in range(rd.i32()):
            keys = []
            for _ in range(rd.i32()):
                t, v, ins, outs = rd.f32(), rd.f32(), rd.f32(), rd.f32()
                weighted = rd.i32()
                rd.f32(), rd.f32()  # in/out weights (unused: no key is weighted)
                if weighted:
                    raise SystemExit("weighted AnimationCurve keys are not supported")
                keys.append([r5(t), r5(v), r5(ins), r5(outs)])
            rd.i32(), rd.i32(), rd.i32()  # pre/post wrap, rotation order
            subs[str(rd.i32())] = keys
        idx = rd.i32()
        name = rd.string()
        forms[str(idx)] = {"name": name, "subforms": subs}
    if rd.p != len(rd.raw):
        raise SystemExit(f"XmlExportedFormData: read {rd.p} of {len(rd.raw)} bytes")
    return forms


# ---------------------------------------------------------------------------------------------
# Stage fixtures
# ---------------------------------------------------------------------------------------------
class StageFixtures:
    def __init__(self, env, scene):
        self.by = {o.path_id: o for o in scene}
        self.cls: dict[int, str | None] = {}
        self.textures: dict[str, object] = {}
        self.notes: list[str] = []
        self.switchers: dict[int, dict] = {}  # GameObject pid -> VolumetricLightBeamSwitcher

    def script(self, o) -> str | None:
        if o.path_id not in self.cls:
            try:
                self.cls[o.path_id] = o.read().m_Script.read().m_ClassName
            except Exception:  # noqa: BLE001
                self.cls[o.path_id] = None
        return self.cls[o.path_id]

    def transform_of_component(self, pid: int) -> int | None:
        o = self.by.get(pid)
        if o is None:
            return None
        return o.read().m_GameObject.read().m_Transform.path_id

    def path(self, tr_pid: int) -> str:
        names = []
        tr = self.by[tr_pid].read()
        while True:
            names.append(tr.m_GameObject.read().m_Name)
            if not tr.m_Father.m_PathID:
                break
            tr = tr.m_Father.read()
        return "/".join(reversed(names))

    def texture_name(self, pptr) -> str | None:
        try:
            if not pptr.m_PathID:
                return None
            t = pptr.deref()
        except Exception:  # noqa: BLE001
            return None
        if t.type.name not in ("Texture2D", "Texture3D"):
            return None
        name = t.read_typetree()["m_Name"]
        self.textures.setdefault(name, t)
        return name

    def renderer_material(self, renderer_pid: int) -> dict | None:
        """The renderer's (first) material as the setter finds it: shader name, saved floats and colours,
        and textures {slot: [name, scale x, scale y, offset x, offset y]}, including the shader's own
        textures (Shader Graph Texture2DAsset nodes, stored as non-modifiable textures)."""
        o = self.by.get(renderer_pid)
        if o is None:
            return None
        mats = o.read().m_Materials
        if not mats:
            return None
        try:
            mat = mats[0].read()
            tt = mats[0].read_typetree()
        except Exception:  # noqa: BLE001
            return None
        props = tt.get("m_SavedProperties", {})
        out = {"floats": {k: r5(v) for k, v in props.get("m_Floats", []) if math.isfinite(v)},
               "colors": {k: [r5(c[ch]) for ch in "rgba"] for k, c in props.get("m_Colors", [])},
               "textures": {}}
        for name, te in mat.m_SavedProperties.m_TexEnvs:
            n = self.texture_name(te.m_Texture)
            if n:
                out["textures"][name] = [n, r5(te.m_Scale.x), r5(te.m_Scale.y), r5(te.m_Offset.x), r5(te.m_Offset.y)]
        try:
            sh = mat.m_Shader.read()
            out["shader"] = sh.m_ParsedForm.m_Name
            for name, pptr in sh.m_NonModifiableTextures:
                n = self.texture_name(pptr)
                if n:
                    out["textures"][name] = [n, 1, 1, 0, 0]
        except Exception:  # noqa: BLE001
            pass
        return out

    def ignore_decal(self) -> dict:
        """MeshRenderers on layer 25 (CoreLayerDefine.IgnoreBeamDecal: chairs, seat floor, stage edge,
        speakers, a logo panel), which the floor pools don't light: transform pids and scene paths
        (the GLB names static-batched renderers by path, extras.renderer)."""
        pids, paths = [], []
        for o in self.by.values():
            if o.type.name != "MeshRenderer":
                continue
            go = o.read().m_GameObject.read()
            if go.m_Layer != 25:
                continue
            tr = go.m_Transform.path_id
            pids.append(tr)
            paths.append(self.path(tr))
        return {"pids": sorted(pids), "paths": sorted(paths)}

    def export(self) -> list[dict]:
        setters = {}
        fixtures = []
        for o in self.by.values():
            if o.type.name != "MonoBehaviour":
                continue
            c = self.script(o)
            if c in ("FixturePropertySetter", "CompoundFixturePropertySetter", "VlbFixturePropertySetter"):
                setters[o.path_id] = (c, o.read_typetree())
            elif c == "Fixture":
                fixtures.append(o)
            elif c == "VolumetricLightBeamSwitcher":
                self.switchers[o.read().m_GameObject.path_id] = o.read_typetree()
        out = []
        for o in fixtures:
            f = o.read_typetree()
            fr = o.read()
            tr = o.read().m_GameObject.read().m_Transform.path_id
            e = {"id": f["fixtureId"], "path": self.path(tr)}
            e["ranges"] = {str(p): ranged(f[name]) for p, name in PROPERTY_FIELDS.items()}
            for name in EXTRA_RANGES:
                e["ranges"][name] = ranged(f[name])
            # 609 GoboSrcColorBlendMode is a BlendMode field, not a RangedFloat: GetDefaultProperty
            # returns it as a float and GetDefaultPropertyRange (0x4FAF68C) builds RangedFloat(value, 0,
            # Fixture.blendModeMax), the largest UnityEngine.Rendering.BlendMode (Fixture..cctor
            # 0x4FB1750: Enum.GetValues(...).Cast<int>().Max() = 10, OneMinusSrcAlpha).
            blend = float(f["goboSrcColorBlendMode"])
            e["ranges"]["609"] = [r5(min(1.0, max(0.0, blend / BLEND_MODE_MAX))), 0.0, BLEND_MODE_MAX]
            e["color"] = [r5(f["color"][k]) for k in "rgba"]
            e["beamBaseMapFactor"] = r5(f["beamBaseMapFactor"])
            e["expAtten"] = int(f["beamExponentialAttenuation"])
            e["tex"] = {name: [self.texture_name(p) for p in getattr(fr, name)] for name in TEXTURE_LISTS}
            cls, s = setters.get(f["internalSetter"]["m_PathID"], (None, None))
            vlb = False
            vlb_setter = None
            compound = None
            if cls == "CompoundFixturePropertySetter":
                compound = f["internalSetter"]["m_PathID"]
                subs = [setters.get(p["m_PathID"], (None, None)) for p in s["fixturePropertySetters"]]
                vlb = any(c == "VlbFixturePropertySetter" for c, _ in subs)
                vlb_setter = next((t for c, t in subs if c == "VlbFixturePropertySetter"), None)
                fps = [t for c, t in subs if c == "FixturePropertySetter"]
                if len(fps) != 1:
                    self.notes.append(f"fixture {e['id']}: compound setter without one FixturePropertySetter")
                    continue
                s = fps[0]
            elif cls != "FixturePropertySetter":
                self.notes.append(f"fixture {e['id']} ({e['path']}): setter {cls} not exported")
                continue
            e["vlb"] = vlb
            # A compound setter turns its own pan/tilt transforms (CompoundFixturePropertySetter.SetPan,
            # 0x4FADA04: localRotation = AngleAxis(pan, localRotation × panAxis), applied at once); its
            # inner FixturePropertySetter has none and only draws the beam and pool.
            pan_tilt = setters[f["internalSetter"]["m_PathID"]][1] if cls == "CompoundFixturePropertySetter" else s
            for key in ("pan", "tilt"):
                t = pan_tilt[f"{key}Transform"]["m_PathID"]
                if t:
                    a = pan_tilt[f"{key}Axis"]
                    e[key] = [t, [r5(a["x"]), r5(a["y"]), r5(a["z"])]]
            for key, field in (("beam", "beamTransform"), ("gobo", "goboTransform")):
                if s[field]["m_PathID"]:
                    e[key] = s[field]["m_PathID"]
            for key, field in (("beamRenderer", "beamRenderer"), ("goboRenderer", "goboRenderer")):
                pid = s[field]["m_PathID"]
                if pid:
                    e[key] = self.transform_of_component(pid)
            e["minimumDim"] = r5(s["minimumDim"])
            e["alwaysShowBeam"] = int(s["alwaysShowBeam"])
            if s["renderSettings"]["m_PathID"]:
                self.notes.append(f"fixture {e['id']}: FixtureRenderSettings (gobo culling) not exported")
            beam_mat = self.renderer_material(s["beamRenderer"]["m_PathID"]) if s["beamRenderer"]["m_PathID"] else None
            gobo_mat = self.renderer_material(s["goboRenderer"]["m_PathID"]) if s["goboRenderer"]["m_PathID"] else None
            shader = (beam_mat or {}).get("shader", "")
            if "BeamCylinder" in shader:
                e["kind"] = "beam"
            elif "Densyoku" in shader:
                e["kind"] = "color"
            elif "noribenLaserLightSc" in shader:
                e["kind"] = "laser"
            else:
                e["kind"] = "other"
            if beam_mat:
                e["beamMaterial"] = beam_mat
            if gobo_mat:
                e["goboMaterial"] = gobo_mat
            if vlb_setter is not None and "tilt" in e:
                beam = self.vlb_beam(e, vlb_setter, compound)
                if beam:
                    e["vlbBeam"] = beam
            out.append(e)
        out.sort(key=lambda e: e["id"])
        self.flares(out)
        return out

    def flares(self, fixtures: list[dict]):
        """Each moving head's lens flare (Inspix.MimicLensFlareByBeamCylinder on its LensFlareSetting, under the
        tilt transform): fixture["flare"] = {"node": the LensFlareSetting Transform pid, "offset":
        lensFlarePosition, "scaleOffset", "minLimit", "tex": overrideFlareTexture}. The beam it follows is
        bspRef (BeamShaderParamReference) -> its provider's beamRenderer, matched to the fixture's. At run time
        the game instantiates the MelpotLensFlare prefab there (Resources, APK resources.assets) and drives it
        from the beam's colour (src/live/dmxRender.ts)."""
        by_renderer = {e["beamRenderer"]: e for e in fixtures if "beamRenderer" in e}
        n = 0
        for o in self.by.values():
            if o.type.name != "MonoBehaviour" or self.script(o) != "MimicLensFlareByBeamCylinder":
                continue
            t, m = o.read_typetree(), o.read()
            if not t.get("activateLensFlare"):
                continue
            bsp = self.by.get(t["bspRef"]["m_PathID"])
            prov = self.by.get(bsp.read_typetree()["beamShaderParamProvider"]["m_PathID"]) if bsp else None
            rend = prov.read_typetree().get("beamRenderer", {}).get("m_PathID") if prov else None
            e = by_renderer.get(self.transform_of_component(rend)) if rend else None
            if e is None:
                self.notes.append(f"lens flare {o.path_id}: no fixture with its beam renderer")
                continue
            pos = t["lensFlarePosition"]
            e["flare"] = {"node": m.m_GameObject.read().m_Transform.path_id,
                          "offset": [r5(pos["x"]), r5(pos["y"]), r5(pos["z"])],
                          "scaleOffset": r5(t["scaleOffset"]), "minLimit": r5(t["minLimit"]),
                          "tex": self.texture_name(m.overrideFlareTexture)}
            n += 1
        self.notes.append(f"{n} lens flares")

    def local_matrix(self, tr_pid: int) -> np.ndarray:
        """A Transform's local TRS as a 4x4 matrix (Unity space)."""
        t = self.by[tr_pid].read_typetree()
        p, q, sc = t["m_LocalPosition"], t["m_LocalRotation"], t["m_LocalScale"]
        return trs_mat([p["x"], p["y"], p["z"]], [q["x"], q["y"], q["z"], q["w"]], np.array([sc["x"], sc["y"], sc["z"]]))

    def vlb_beam(self, e: dict, setter: dict, compound: int) -> dict | None:
        """The fixture's VolumetricLightBeamSD variant (VLB 2.2.3), which a VolumetricLightBeamSwitchingTrack
        clip turns on in place of the BeamCylinder (src/live/dmxRender.ts has the rest):
        "parent" = the tilt transform it hangs under, "matrix" = its pose relative to it (glTF space, column
        major: its GameObject starts inactive, so the stage GLB doesn't have it), "hide" = the switcher's
        defaultBeam Transform (VolumetricLightBeamSwitcher.ActivateVolumetricBeam, 0x4FCA2E8, deactivates it),
        "minimumDim" (VlbFixturePropertySetter: the renderer is on above it), and the VLB fields a clip
        doesn't set and the setter doesn't derive from the fixture: depthBlendDistance,
        cameraClippingDistance, geomCap (geomMeshType 0 = the shared mesh: VLBConfigOverride's 10 sides, 4
        segments), tiltFactor."""
        o = self.by.get(setter["volumetricLightBeam"]["m_PathID"])
        if o is None:
            self.notes.append(f"fixture {e['id']}: VLB setter without its VolumetricLightBeamSD")
            return None
        v = o.read_typetree()
        tilt = e["tilt"][0]
        tr = o.read().m_GameObject.read().m_Transform.path_id
        m = np.eye(4)
        cur = tr
        while cur != tilt:
            m = self.local_matrix(cur) @ m
            father = self.by[cur].read().m_Father.m_PathID
            if not father:
                self.notes.append(f"fixture {e['id']}: its VLB isn't under the tilt transform")
                return None
            cur = father
        sw = self.switchers.get(self.by[compound].read().m_GameObject.path_id)
        if not sw or not sw["defaultBeam"]["m_PathID"]:
            # without a switcher nothing activates the VLB
            self.notes.append(f"fixture {e['id']}: VLB without a VolumetricLightBeamSwitcher (left out)")
            return None
        hide = self.by[sw["defaultBeam"]["m_PathID"]].read().m_Transform.path_id
        if v["geomMeshType"] != 0 or v["dimensions"] != 0:
            self.notes.append(f"fixture {e['id']}: VLB geomMeshType {v['geomMeshType']} / dimensions {v['dimensions']}"
                              " (the viewer draws the shared 3D mesh)")
        return {"parent": tilt, "matrix": gltf_matrix(m), "hide": hide,
                "minimumDim": r5(setter["minimumDim"]), "depthBlendDistance": r5(v["depthBlendDistance"]),
                "cameraClippingDistance": r5(v["cameraClippingDistance"]), "geomCap": int(v["geomCap"]),
                "tiltFactor": [r5(v["tiltFactor"]["x"]), r5(v["tiltFactor"]["y"])]}

    def look_at_targets(self, fixtures: list[dict]) -> dict[str, dict]:
        """Scene path -> what a LightLookAtTrack named after it drives: {"fixture": fixtureId, "node": the
        setter's Transform pid, "cache": bool}. The track's binding isn't serialized (CreateTrackMixer,
        0x4FF3AE4, reads PlayableDirector.GetGenericBinding at run time); the game binds it by name, to
        GetComponent<BasePropertySetter>() of the GameObject at that path: the first setter in component
        order (a CompoundFixturePropertySetter before its inner FixturePropertySetter). "cache" is
        RegisterDependency's canUseCache: a FixturePropertySetter (in play mode), whose current pan/tilt
        LightLookAtMixerBehaviour.CalcCurrentLocalDirection reads from the setter's cache; for any other
        setter it reads the pan/tilt transforms' localEulerAngles."""
        paths = collections.Counter(e["path"] for e in fixtures)
        ids = {e["path"]: e["id"] for e in fixtures if paths[e["path"]] == 1}
        for p, n in sorted(paths.items()):
            if n > 1:
                self.notes.append(f"{n} fixtures at {p}: a look-at track named after it can't be bound")
        out, seen = {}, collections.Counter()
        for o in self.by.values():
            if o.type.name != "Transform":
                continue
            path = self.path(o.path_id)
            if path not in ids:
                continue
            seen[path] += 1
            for c in o.read().m_GameObject.read().m_Components:
                co = self.by.get(c.path_id if hasattr(c, "path_id") else c.m_PathID)
                cls = self.script(co) if co is not None and co.type.name == "MonoBehaviour" else None
                if cls in ("FixturePropertySetter", "CompoundFixturePropertySetter", "VlbFixturePropertySetter"):
                    out[path] = {"fixture": ids[path], "node": o.path_id, "cache": cls == "FixturePropertySetter"}
                    break
        for p in sorted(p for p, n in seen.items() if n > 1):
            self.notes.append(f"{seen[p]} objects at {p}: a look-at track named after it can't be bound")
            out.pop(p, None)
        return out

    def part_paths(self, fixtures: list[dict]) -> list[tuple[int, str, str]]:
        """(fixtureId, part, scene path) of every renderer or node the viewer draws for a fixture: "beam" (the
        BeamCylinder renderer), "gobo" (the BeamDecal pool), "laser" (a LaserLightQuad), "color" (a Densyoku mesh),
        "flare" (the lens flare's node), "vlb" (the VolumetricLightBeam's parent). A timeline track named after
        one of these paths or an ancestor of it acts on that part (TimelineBinding binds tracks by name)."""
        out = []
        for e in fixtures:
            beam = {"laser": "laser", "color": "color"}.get(e["kind"], "beam")
            for part, pid in ((beam, e.get("beamRenderer")), ("gobo", e.get("goboRenderer")),
                              ("flare", (e.get("flare") or {}).get("node")), ("vlb", (e.get("vlbBeam") or {}).get("parent"))):
                if pid and pid in self.by:
                    out.append((e["id"], part, self.path(pid)))
        return out


# ---------------------------------------------------------------------------------------------
# Timelines
# ---------------------------------------------------------------------------------------------
def mix_durations(c: dict) -> tuple[float, float]:
    """TimelineClip.mixInDuration / mixOutDuration: the blend when the clip overlaps a neighbour
    (m_BlendIn/OutDuration >= 0), else the ease."""
    bi, bo = c.get("m_BlendInDuration", -1.0), c.get("m_BlendOutDuration", -1.0)
    return (bi if bi >= 0 else c.get("m_EaseInDuration", 0.0)), (bo if bo >= 0 else c.get("m_EaseOutDuration", 0.0))


class TimelineDmx:
    def __init__(self, env, laser_floats: set[str] = frozenset()):
        self.rd = TimelineReader(env)
        self.by = self.rd.by_pid
        self.stats = collections.Counter()
        # a material binding's attribute: CRC32 of the property name in its low 28 bits
        self.laser_props = {zlib.crc32(n.encode()) & 0x0FFFFFFF: n for n in laser_floats}

    def director_bindings(self) -> dict[int, int]:
        """FixtureSequenceTrack pid -> bound GameObject pid, from every PlayableDirector's scene bindings."""
        out = {}
        for d in (o for o in self.rd.env.objects if o.type.name == "PlayableDirector"):
            for b in d.read_typetree().get("m_SceneBindings", []):
                k, v = b["key"]["m_PathID"], b["value"]["m_PathID"]
                if k and v:
                    out[k] = v
        return out

    def cues_under(self, go_pid: int) -> list:
        """FixtureCue components under a GameObject in GetComponentsInChildren(true) order (depth-first,
        the object's own components before its children)."""
        out = []

        def visit(tr):
            go = tr.m_GameObject.read()
            for c in go.m_Components:
                pid = c.path_id if hasattr(c, "path_id") else c.m_PathID
                co = self.by.get(pid)
                if co is not None and co.type.name == "MonoBehaviour" and self.rd.script(co) == "FixtureCue":
                    out.append(co)
            for ch in tr.m_Children:
                visit(ch.read())

        visit(self.by[go_pid].read().m_Transform.read())
        return out

    @staticmethod
    def cue_json(tt: dict) -> dict:
        values, effects = {}, {}
        for en in tt.get("valueLayerEntities", []):
            vals = [[d["property"], r5(d["value"])] for d in en.get("dataArray", [])]
            if vals:
                values.setdefault(str(en["fixtureId"]), []).extend(vals)
        for en in tt.get("effectLayerEntities", []):
            eff = [[d["property"], d["formIndex"], d["subformIndex"], r5(d["speed"]), d["direction"], r5(d["lowValue"]),
                    r5(d["highValue"]), r5(d["phaseOffset"]), r5(d["width"]), int(d["flipWing"]), r5(d["shots"])]
                   for d in en.get("dataArray", [])]
            if eff:
                effects.setdefault(str(en["fixtureId"]), []).extend(eff)
        return {"name": tt.get("displayName", ""), "beam": r5(tt.get("beamIntensity", 0)),
                "gobo": r5(tt.get("goboIntensity", 0)), "values": values, "effects": effects}

    def look_at_clip(self, c: dict, offset: float, end: float, track_avatar: int) -> dict | None:
        """A LightLookAtClip: its window and mix (as FixtureSequenceTrack clips), whether it follows the
        members every frame (IsFollowing) or keeps the point it took at its start, FollowZeroHeight, the
        SmoothDamp time, and the tracking points [[characterId, HumanBodyBones, weight], ...]. The old
        single-bone form (useComplexBasePoint off: the track's avatarCostumeId, which is a character id,
        and humanBones) gives the same point as one tracking point (AvatarTracePosition's simple and
        one-point complex paths agree)."""
        a = self.by.get(c["m_Asset"]["m_PathID"])
        if a is None or a.type.name != "MonoBehaviour" or self.rd.script(a) != "LightLookAtClip":
            self.stats["look-at clips that aren't LightLookAtClips (skipped)"] += 1
            return None
        b = a.read_typetree()
        s0 = offset + c["m_Start"]
        s1 = min(s0 + c["m_Duration"], end)
        if s1 <= s0:
            return None
        if c.get("m_MixInCurve", {}).get("m_Curve") or c.get("m_MixOutCurve", {}).get("m_Curve"):
            self.stats["custom mix curves (ignored)"] += 1
        if b["useComplexBasePoint"]:
            points = [[p["characterId"], p["bone"], r5(p["weight"])] for p in b["trackingPoints"]]
        else:
            points = [[track_avatar, b["humanBones"], 1.0]]
            self.stats["look-at clips with a single bone (old form)"] += 1
        mi, mo = mix_durations(c)
        return {"start": r5(s0), "end": r5(s1), "mixIn": r5(mi), "mixOut": r5(mo), "follow": bool(b["IsFollowing"]),
                "zeroHeight": bool(b["FollowZeroHeight"]), "smooth": r5(b["smoothTimeSec"]), "points": points}

    def export(self, look_at_targets: dict[str, dict], part_paths: list[tuple[int, str, str]]) -> dict:
        bindings = self.director_bindings()
        tracks = []
        look_ats = []
        vlbs = []
        root_boosts = []
        activations = []
        materials = []
        for i, (tl_tt, offset, end) in enumerate(self.rd.sub_timelines()):
            # the segment window the sub-timeline plays in (its ControlTrack clip): outside it its tracks act on nothing
            window = [r5(self.rd.begins[i]), r5(end) if math.isfinite(end) else None]
            for o, tt in self.rd.tracks(tl_tt):
                cls = self.rd.script(o)
                name = tt.get("m_Name", "")
                if cls in ("ActivationTrack", "AnimationTrack") and not name.startswith("Root/"):
                    # a venue object, bound by name (Root/...: the timeline prefab's own objects)
                    under = collections.defaultdict(list)
                    for fid, part, path in part_paths:
                        if path == name or path.startswith(name + "/"):
                            under[fid].append(part)
                    if cls == "ActivationTrack":
                        activations += [{**a, "window": window} for a in self.activation_track(tt, offset, end, under)]
                    elif under:
                        materials += [{**m, "window": window} for m in self.material_track(tt, offset, end, under)]
                    continue
                if cls == "LightLookAtTrack":
                    target = look_at_targets.get(tt["m_Name"])
                    if target is None:
                        self.stats[f"look-at tracks on no fixture ({tt['m_Name']})"] += 1
                        continue
                    clips = [x for c in tt.get("m_Clips", []) if (x := self.look_at_clip(c, offset, end, tt.get("avatarCostumeId", 0)))]
                    if clips:
                        # clip order kept: it is the mixer's input order (PlayableBlendWeight takes the
                        # first two inputs with weight)
                        look_ats.append({**target, "name": tt["m_Name"], "clips": clips})
                        self.stats["look-at tracks"] += 1
                        self.stats["look-at clips"] += len(clips)
                    continue
                if cls == "VolumetricLightBeamSwitchingTrack":
                    v = self.vlb_track(tt, offset, end)
                    if v:
                        vlbs.append(v)
                    continue
                if cls == "BeamRootBoostTrack":
                    rb = self.root_boost_track(tt, offset, end)
                    if rb:
                        root_boosts.append(rb)
                    continue
                if cls != "FixtureSequenceTrack":
                    continue
                go = bindings.get(o.path_id)
                if go is None:
                    self.stats["unbound tracks"] += 1
                    continue
                cue_objs = self.cues_under(go)
                cues = [self.cue_json(c.read_typetree()) for c in cue_objs]
                clips = []
                for c in tt.get("m_Clips", []):
                    a = self.by.get(c["m_Asset"]["m_PathID"])
                    if a is None:
                        continue
                    b = a.read_typetree()["template"]
                    s0 = offset + c["m_Start"]
                    s1 = min(s0 + c["m_Duration"], end)
                    if s1 <= s0:
                        continue
                    mi, mo = mix_durations(c)
                    if c.get("m_MixInCurve", {}).get("m_Curve") or c.get("m_MixOutCurve", {}).get("m_Curve"):
                        self.stats["custom mix curves (ignored)"] += 1
                    fades = lambda key: [[f["fixtureId"], f["property"], r5(f["fadeSeconds"])] for f in b.get(key, [])]  # noqa: E731
                    clips.append([r5(s0), r5(s1), r5(c.get("m_ClipIn", 0.0)), r5(c.get("m_TimeScale", 1.0)), r5(mi), r5(mo),
                                  b["cueIndex"], r5(b["speedScale"]), r5(b["syncEffectTime"]), r5(b["fadePosition"]),
                                  r5(b["fadeColor"]), r5(b["fadeFocus"]), fades("individualFade"), fades("individualDelay")])
                    if b["fadePosition"] or b["fadeColor"] or b["fadeFocus"]:
                        self.stats["category fades"] += 1
                    if b.get("individualFade") or b.get("individualDelay"):
                        self.stats["individual fades/delays"] += 1
                clips.sort(key=lambda k: (k[0], k[1]))
                tracks.append({"name": tt["m_Name"], "start": r5(offset), "end": r5(end) if math.isfinite(end) else None,
                               "clips": clips, "cues": cues})
                self.stats["tracks"] += 1
                self.stats["clips"] += len(clips)
                self.stats["cues"] += len(cues)
        out = {"tracks": tracks}
        if look_ats:
            out["lookAts"] = look_ats
        if vlbs:
            out["vlb"] = vlbs
        if root_boosts:
            out["rootBoost"] = root_boosts
        if activations:
            out["activations"] = activations
        if materials:
            out["materials"] = materials
        return out

    def activation_track(self, tt: dict, offset: float, end: float, under: dict[int, list[str]]) -> list[dict]:
        """A Timeline ActivationTrack on a venue object: while the segment plays the object is active only inside
        its clips (ActivationMixerPlayable), so the fixture parts under it are drawn only then. -> one entry per
        fixture: {"name", "fixture", "parts", "clips": [[start, end], ...]} (segment seconds, sorted); export() adds
        "window", the segment span the sub-timeline plays in (outside it the parts show)."""
        if not under:
            self.stats["activation tracks on no fixture part (not played)"] += 1
            return []
        clips = sorted([r5(offset + c["m_Start"]), r5(min(offset + c["m_Start"] + c["m_Duration"], end))]
                       for c in tt.get("m_Clips", []) if offset + c["m_Start"] < end)
        if not clips:  # still a mixer (ActivationTrack.CanCompileClips: !hasClips || ...): the object is off throughout
            self.stats["activation tracks without clips (parts off for the segment)"] += 1
        # PostPlaybackState (Active, Inactive, Revert, LeaveAsIs): what the object keeps after the segment. The viewer
        # draws every part again then, which is what Revert and Active give, and LeaveAsIs when the last clip runs
        # to the segment's end
        post = tt.get("m_PostPlaybackState", 3)
        if post == 1 or (post == 3 and math.isfinite(end) and (not clips or clips[-1][1] < end - 0.05)):
            self.stats["activation tracks leaving their object inactive after the segment (not played)"] += 1
        self.stats["activation tracks"] += 1
        return [{"name": tt["m_Name"], "fixture": fid, "parts": sorted(set(parts)), "clips": clips}
                for fid, parts in sorted(under.items())]

    MATERIAL_RATE = 30.0  # samples a second of an animated material value

    def material_track(self, tt: dict, offset: float, end: float, under: dict[int, list[str]]) -> list[dict]:
        """A Timeline AnimationTrack on a laser's LaserLightQuad: its clips animate the renderer's material floats
        (generic bindings on the MeshRenderer, typeID 23, attribute = CRC32 of the property name in the low 28
        bits). -> {"name", "fixture", "clips": [{"start", "end", "post", "floats": {property: value, or samples
        every 1/30 s of the clip}}]}; "post" = the clip's post-extrapolation mode (1 Hold: its last values stay
        until the next clip starts, within the sub-timeline's "window" export() adds). Clips here tile their
        segments; overlapping clips would blend, other extrapolation modes and looping AnimationClips aren't ported
        (counted in the stats)."""
        if set(p for parts in under.values() for p in parts) - {"laser"}:
            self.stats["animation tracks on fixture parts other than lasers (not played)"] += 1
            return []
        fid = next(iter(under))
        clips = []
        for c in tt.get("m_Clips", []):
            asset = self.rd.get(c["m_Asset"])
            clip = self.rd.get(asset.read_typetree().get("m_Clip")) if asset else None
            if clip is None:
                continue
            ct = clip.read_typetree()
            gb = ct["m_ClipBindingConstant"]["genericBindings"]
            # only the quad's own material floats: one curve per binding, so binding k is curve k (a Transform
            # binding takes 3-4 curves, and a non-zero path is another object under the bound one)
            if any(b["typeID"] != 23 or b["path"] for b in gb):
                self.stats["laser material clips binding more than the quad's material (skipped)"] += 1
                continue
            names = {}
            for k, b in enumerate(gb):
                names[k] = self.laser_props.get(b["attribute"] & 0x0FFFFFFF)
                if names[k] is None:
                    self.stats["laser material bindings not on a known float (skipped)"] += 1
            # (pre-extrapolation Hold before a first clip at the window's start, as here, changes nothing)
            if c.get("m_PreExtrapolationMode", 0) not in (0, 1) or c.get("m_PostExtrapolationMode", 0) not in (0, 1) \
                    or ct["m_MuscleClip"].get("m_LoopTime"):
                self.stats["laser material clips looping or extrapolating (held / clamped instead)"] += 1
            times, values, _ = UA.decode_clip(ct)
            s0 = offset + c["m_Start"]
            s1 = min(s0 + c["m_Duration"], end)
            if s1 <= s0:
                continue
            n = max(2, int(math.ceil((s1 - s0) * self.MATERIAL_RATE)) + 1)
            local = np.minimum(np.arange(n) / self.MATERIAL_RATE, s1 - s0) * c.get("m_TimeScale", 1.0) + c.get("m_ClipIn", 0.0)
            floats = {}
            for k, prop in names.items():
                if prop is None:
                    continue
                v = values[k]
                floats[prop] = r5(float(v[0])) if float(v.max() - v.min()) <= 1e-6 else \
                    [r5(x) for x in np.interp(local, times, v)]
            clips.append({"start": r5(s0), "end": r5(s1), "post": c.get("m_PostExtrapolationMode", 0),
                          "rate": self.MATERIAL_RATE, "floats": floats})
        if not clips:
            return []
        self.stats["laser material tracks"] += 1
        return [{"name": tt["m_Name"], "fixture": fid, "clips": sorted(clips, key=lambda x: x["start"])}]

    VLB_CLIP_FIELDS = ("intensityInside", "intensityOutside", "blendingMode", "glareFrontal", "glareBehind",
                       "overrideFresnelPow", "fresnelPow", "overrideSpotAngle", "spotAngle", "overrideConeRadiusStart",
                       "coneRadiusStart", "fallOffStart", "overrideFallOffEnd", "fallOffEnd", "noiseMode",
                       "noiseIntensity", "noiseScaleUseGlobal", "noiseScaleLocal", "noiseVelocityUseGlobal",
                       "attenuationEquation", "attenuationCustomBlending")

    def root_boost_track(self, tt: dict, offset: float, end: float) -> dict | None:
        """An Inspix.Dmx.Timeline.BeamRootBoostTrack: its targetIds (fixtures under fixtureReferenceBindableField,
        every one in the dump "Fixtures") and clips [start, end, mixIn, mixOut, power, range, atten]
        (BeamRootBoostBehaviour rootBoostPower / Range / AttenPower). BeamRootBoostMixerBehaviour.ProcessFrame
        (0x4FCA4F8) sums value × weight over the clips with weight > 0 and, if any, puts each sum on the fixtures
        as the programmer value of RootBoostPower / Range / AttenPower (509-511) at weight 1, flushed
        (SetValues 0x4FCA728); OnGraphStart and OnGraphStop set the fixtures' defaults (SetDefaultValues)."""
        clips = []
        for c in tt.get("m_Clips", []):
            a = self.by.get(c["m_Asset"]["m_PathID"])
            if a is None or self.rd.script(a) != "BeamRootBoostClip":
                self.stats["root boost clips that aren't BeamRootBoostClips (skipped)"] += 1
                continue
            b = a.read_typetree()["template"]
            s0 = offset + c["m_Start"]
            s1 = min(s0 + c["m_Duration"], end)
            if s1 <= s0:
                continue
            mi, mo = mix_durations(c)
            if c.get("m_MixInCurve", {}).get("m_Curve") or c.get("m_MixOutCurve", {}).get("m_Curve"):
                self.stats["custom mix curves (ignored)"] += 1
            clips.append([r5(s0), r5(s1), r5(mi), r5(mo), r5(b["rootBoostPower"]), r5(b["rootBoostRange"]),
                          r5(b["rootBoostAttenPower"])])
        if not clips:
            return None
        self.stats["root boost tracks"] += 1
        self.stats["root boost clips"] += len(clips)
        clips.sort(key=lambda k: (k[0], k[1]))
        return {"fixtures": list(tt.get("targetIds", [])), "clips": clips}

    def vlb_track(self, tt: dict, offset: float, end: float) -> dict | None:
        """An Inspix.Dmx.Timeline.VolumetricLightBeamSwitchingTrack: its targetFixtureIds and clips [start, end,
        clipData] (VolumetricLightBeamClipData: what VlbFixturePropertySetter.SetVlbParam, 0x4FC89F4, copies onto
        the beam; the override* flags pick the clip's value over the one derived from the fixture). While a
        clip has weight (VolumetricLightBeamSwitchingMixerBehaviour.ProcessFrame, 0x4FCD018) its fixtures show
        the VLB instead of the BeamCylinder; overlapping clips blend (VolumetricLightBeamClipData.Blend,
        dmx.ts vlbMix)."""
        clips = []
        for c in tt.get("m_Clips", []):
            a = self.by.get(c["m_Asset"]["m_PathID"])
            if a is None or a.type.name != "MonoBehaviour":
                continue
            d = a.read_typetree()["clipData"]
            s0 = offset + c["m_Start"]
            s1 = min(s0 + c["m_Duration"], end)
            if s1 <= s0:
                continue
            data = {k: (r5(d[k]) if isinstance(d[k], float) else int(d[k])) for k in self.VLB_CLIP_FIELDS}
            data["noiseVelocityLocal"] = [r5(d["noiseVelocityLocal"][k]) for k in "xyz"]
            data["skewingLocalForwardDirection"] = [r5(d["skewingLocalForwardDirection"][k]) for k in "xyz"]
            if d.get("intensityModeAdvanced"):
                self.stats["VLB clips with intensityModeAdvanced (ignored)"] += 1
            clips.append([r5(s0), r5(s1), data])
        if not clips:
            return None
        self.stats["VLB tracks"] += 1
        self.stats["VLB clips"] += len(clips)
        clips.sort(key=lambda k: (k[0], k[1]))
        return {"fixtures": list(tt.get("targetFixtureIds", [])), "clips": clips}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("live_dir", type=Path, help="live folder with index.json (dmx.json is written here)")
    ap.add_argument("--stage", help="venue id (default: index.json's stage)")
    ap.add_argument("--forms", type=Path, help="client APK or its data.unity3d with XmlExportedFormData "
                    "(default: the first .inspect-tmp/llll-alfa/dl/*.apk)")
    ap.add_argument("--stand-in-stages", type=stand_in_stages, default=[], metavar="NN,NN", help=STAND_IN_HELP)
    ap.add_argument("--fallback", metavar="TIMELINE",
                    help="timeline whose cues the viewer plays in segments without their own, e.g. the hall's "
                         "pre-show house lights 3d_timeline_0031049371 (stand-in stages apply to it too)")
    a = ap.parse_args()
    main_dir = find_main(Path(__file__).resolve().parent)
    index = UA.BundleIndex(main_dir / ".inspect-tmp" / "ios_index.jsonl")
    live = json.loads((a.live_dir / "index.json").read_text())
    stage = a.stage or live.get("stage")
    if not stage:
        raise SystemExit("no stage id (index.json has none; pass --stage)")
    forms_path = a.forms or next(iter(sorted((main_dir / ".inspect-tmp" / "llll-alfa" / "dl").glob("*.apk"))), None)
    if forms_path is None:
        raise SystemExit("no client APK for the effect forms; pass --forms")

    if a.fallback and stand_in(index, a.fallback, a.stand_in_stages) is None:
        raise SystemExit(f"--fallback {a.fallback}: not in the bundle index")

    out_dir = a.live_dir / "dmx"
    out_dir.mkdir(parents=True, exist_ok=True)
    client = apk_env(forms_path)
    forms = load_forms(client)
    print(f"forms: {len(forms)} from {forms_path.name}")

    container = f"Assets/school-resources/AssetBundles/Live/3d/Scenes/{stage}.unity"
    env, scene, n_bundles, missing = load_closure(index, container)
    sf = StageFixtures(env, scene)
    fixtures = sf.export()
    kinds = collections.Counter(f["kind"] for f in fixtures)
    print(f"{stage}: {len(fixtures)} fixtures {dict(kinds)}" + (f", missing deps {missing}" if missing else ""))
    for n in sf.notes:
        print("  note:", n)

    textures = {}
    textures3d = {}
    for name, t in sorted(sf.textures.items()):
        if t.type.name == "Texture3D":
            dec = decode_texture3d(t)
            if dec is None:
                print(f"  note: Texture3D {name}: format {t.read_typetree()['m_Format']} not handled, left out")
                continue
            data, size = dec
            (out_dir / f"{name}.bin").write_bytes(data)
            textures[name] = f"dmx/{name}.bin"
            textures3d[name] = size
            continue
        img = t.read().image
        save_webp(img, out_dir / f"{name}.webp")
        textures[name] = f"dmx/{name}.webp"

    vlb_noise = None
    if any("vlbBeam" in f for f in fixtures):
        (out_dir / "vlb_noise3d.bin").write_bytes(load_vlb_noise(client))
        vlb_noise = "dmx/vlb_noise3d.bin"
        print(f"  {sum('vlbBeam' in f for f in fixtures)} VLB beams")

    timelines, stand_ins = {}, {}
    fixture_ids = {f["id"] for f in fixtures}
    look_at_targets = sf.look_at_targets(fixtures)
    part_paths = sf.part_paths(fixtures)
    laser_floats = {k for f in fixtures if f["kind"] == "laser" for k in (f.get("beamMaterial") or {}).get("floats", {})}
    wanted = sorted({t["timeline"] for t in live["timelines"]})
    if a.fallback and a.fallback not in wanted:
        wanted.append(a.fallback)
    for tl in wanted:
        src = stand_in(index, tl, a.stand_in_stages)
        if src is None:  # left out of dmx.json: the viewer plays the fallback there (null = no sequences)
            print(f"  {tl}: not in the bundle index, skipped")
            continue
        tenv, _ = index.load_closure(src)
        td = TimelineDmx(tenv, laser_floats)
        data = td.export(look_at_targets, part_paths)
        if not data["tracks"]:
            # (a segment without sequences keeps the fixtures as the last one left them; the viewer
            # only aims lights in segments it plays sequences for)
            timelines[tl] = None
            dropped = f", {len(data['lookAts'])} look-at tracks dropped" if data.get("lookAts") else ""
            dropped += f", {len(data['vlb'])} VLB tracks dropped" if data.get("vlb") else ""
            dropped += f", {len(data['activations'])} activations dropped" if data.get("activations") else ""
            dropped += f", {len(data['materials'])} laser material tracks dropped" if data.get("materials") else ""
            print(f"  {tl}: no fixture sequences{dropped}")
            continue
        note = ""
        if src != tl or tl[19:21] != stage[-2:]:
            # another stage's cues: entries on fixtures this venue lacks are dropped by the viewer
            entries = [(int(fid), len(v)) for tr in data["tracks"] for c in tr["cues"]
                       for part in ("values", "effects") for fid, v in (c.get(part) or {}).items()]
            lost = sum(n for fid, n in entries if fid not in fixture_ids)
            total = sum(n for _, n in entries)
            if src != tl:
                stand_ins[tl] = src
            note = f"{f' from {src}' if src != tl else ''}, {lost}/{total} cue entries on fixtures {stage} lacks"
        path = out_dir / f"{tl}.json"
        path.write_text(json.dumps(data, separators=(",", ":")))
        timelines[tl] = f"dmx/{tl}.json"
        print(f"  {tl}{note}: {dict(td.stats)} ({path.stat().st_size / 1e3:.0f} kB)")

    out = {"format": "live-dmx/1", "stage": stage, "forms": forms, "fixtures": fixtures, "textures": textures,
           **({"textures3d": textures3d} if textures3d else {}),
           "ignoreDecal": sf.ignore_decal(), "timelines": timelines}
    if stand_ins:
        out["standIns"] = stand_ins
    if vlb_noise:
        out["vlbNoise"] = vlb_noise
    if a.fallback:
        if not timelines.get(a.fallback):
            raise SystemExit(f"--fallback {a.fallback}: no fixture sequences exported for it")
        out["fallback"] = a.fallback
    path = a.live_dir / "dmx.json"
    path.write_text(json.dumps(out, separators=(",", ":"), ensure_ascii=False))
    print(f"wrote {path} ({path.stat().st_size / 1e3:.0f} kB), {len(textures)} textures")


if __name__ == "__main__":
    main()
