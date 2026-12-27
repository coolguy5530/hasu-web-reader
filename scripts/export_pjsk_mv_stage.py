#!/usr/bin/env python3
"""Export a Project Sekai MV's stage from the game's bundles (docs/pjsk-mv.md, phase 4) into the shape pjsk-hasu's
stage player reads (`pjsk-3d-stage/1`: stage.json + stage.glb, src/mv/stage/MvEnvironment.ts):

  <out>/stage.glb    the stage prefab (live_pv/model/stage/<stageId>), the MV's stage decorations
                     (live_pv/model/stage_decoration/<id>) and its camera decoration (live_pv/model/camera_decoration/<mv>,
                     when MusicVideoData.cameraInfo.hasCameraDecoration) under one root, as glTF: one node per GameObject
                     (inactive ones too: the timelines switch them), node extras.stageId = "<binding>:<path>" (binding
                     "Stage", "StageDecoration<n>" or "CameraDecoration", path the GameObject path including its prefab
                     root), one mesh per MeshRenderer. Materials are named "<binding>/<material>" and carry no images
                     (stage.json has them).
  <out>/stage.json   format, materials (shader, floats, colors, textures {slot: {uri, scale, offset}}, the shader pass's
                     blend / depth / cull state, render queue), nodes (id, active, rendererEnabled), roots (each binding's
                     prefab root), tracks and lightTracks (the stage and light timelines, live_pv/timeline/<mv>/stage and
                     /light: each clip's schedule and its curves as cubic segments, timeline_tracks), and a report.
  <out>/tex/*.webp   every texture a material uses (quality 92; lossless for data textures), and *.ktx2 the game's
                     own ASTC 6x6 blocks for the GPUs that take them (texture spec `ktx2`); the MV's override textures
                     (stage_override_texture/<mv>, when MusicVideoData.stageInfo.overrideTexture) replace the stage's
                     by name.

  stage.json also has the LiveMonitor screens (`monitors`), the light controllers (`controllers`: ShaderProperty,
  ShaderPropertyGroup, LookAtAxis: MvStageExporter.controllers), the camera rigs' CameraAdjustment tracks
  (`cameraAdjustment`, from live_pv/timeline/<mv>/camera: resolve_camera_adjustment), and for the planar floor
  reflection the PlanarReflection components (`planarReflection`) and, from live_pv/timeline/<mv>/effect, the water
  surface's material values per frame (`waterSurface`) and the reflection colour blend clips (`reflectionColorBlend`:
  effect_reflection_tracks), the height fog volume and its clips (`heightFog`: height_fog), the decorations' lens
  flares (`lensFlares`: MvStageExporter.lens_flares) and the light control groups' tracks (`controlGroupTracks`:
  control_group_tracks).

Reuses export_live_stage.py's StageExporter for the meshes (primitive_set: Unity -> glTF axes, winding, UV v' = 1 - v)
and texture decoding. Not exported here: particle systems (export_pjsk_mv_effects.py), the penlights
(export_pjsk_mv_penlight.py).

  uv run --group pjsk --with pygltflib python -I scripts/export_pjsk_mv_stage.py --bundles <data-inspect/pjsk/bundles> \\
      --mv 474 --out <public/assets/pjsk/mv/0474/stage>
"""
from __future__ import annotations

import argparse
import collections
import io
import json
import os
import plistlib
import math
import struct
import sys
import warnings
import zlib
from pathlib import Path

import numpy as np
import UnityPy

sys.path.insert(0, str(Path(__file__).resolve().parent))
UnityPy.config.FALLBACK_UNITY_VERSION = "2022.3.52f1"  # PJSK strips the version from bundle headers
warnings.filterwarnings("ignore", module="UnityPy")

import pygltflib as G  # noqa: E402
import unity_assets as UA  # noqa: E402
from export_live_stage import StageExporter, forward_state  # noqa: E402
from pjsk_fetch import bundle_dependencies  # noqa: E402
from unity_gltf import try_deref, ref_key  # noqa: E402

FORMAT = "pjsk-3d-stage/1"

# generic binding typeIDs; a Transform attribute's curves (1 localPosition, 2 localRotation, 3 localScale, 4 Euler)
GAMEOBJECT, TRANSFORM, RENDERER, BEHAVIOUR, SKINNED = 1, 4, 23, 114, 137
# a binding on the Renderer base class (Unity class ID 25): the MeshRenderer or SkinnedMeshRenderer on that GameObject,
# whichever it has (0475's "Now Loading" and "Guitar Solo" signs, switched on and off by `m_Enabled`)
ANY_RENDERER = 25
TRANSFORM_CURVES = {1: 3, 2: 4, 3: 3, 4: 3}
TRANSFORM_PROPS = {1: "position", 2: "quaternion", 3: "scale", 4: "quaternion"}
EULER_ZXY = 4  # Unity's RotationOrder.OrderZXY, Quaternion.Euler's (src/mv/stage/tracks.ts EULER_ORDERS)
# an Euler binding's customType is its curves' RotationOrder: 4 on most stage clips, 0 (XYZ, FBX-authored) on the props'
# and 18 MVs' stage clips; Unity sampling 0383's prop clips agrees within 0.04 degrees (2026-12-21), ZXY was off by
# up to 179


def crc(s: str) -> int:
    return zlib.crc32(s.encode())


M_ISACTIVE, M_ENABLED = crc("m_IsActive"), crc("m_Enabled")

# The light components' animated fields, from the game's code (7.2.0 JP Il2Cpp dump: SekaiAmbientLight TypeDefIndex
# 5105, SekaiDirectionalLight 5108, SekaiCharacterDirectionalLight 5107, SekaiCharacterAmbientLight 15535,
# SekaiCharacterRimLight 15537, SekaiGlobalSettings 15541). The light objects are the game's own scene, in no bundle, so
# their typetrees aren't at hand: c = Color (a curve per channel), v = Vector3, anything else one curve.
LIGHT_FIELDS = {
    # the fog and all-light intensity every live shader reads (SekaiGlobalSettings.Update sets _SekaiFogColor, the fog
    # factor from fogStart / fogEnd, and the all-light intensity, each frame). Not `quality` (Shader.globalMaximumLOD):
    # 31 MVs animate it to 0, no GraphicsQuality value (High 500, Middle 300, Low 100), and their official videos are
    # drawn at full quality, so something else sets it; the report's "field not in LIGHT_FIELDS" for them is that one
    "SekaiGlobalSettings": "fogColor:c fogStart fogEnd intensity",
    "SekaiAmbientLight": "ambientColor:c intensity glowIntensity",
    "SekaiDirectionalLight": "shadowColor:c shadowThreshold",
    "SekaiCharacterDirectionalLight": "useFaceShadowLimiter faceShadowLimitRange shadowTexWeight useShadowFade fade "
                                      "shadowWidth useHsvControl hue saturation value contrast",
    "SekaiCharacterAmbientLight": "ambientColor:c intensity specularColor:c outlineColor:c outlineBlending formationId",
    "SekaiCharacterRimLight": "rimColor:c range edgeSmoothness emission directionMode rimDirectionVector:v lightInfluence "
                              "isUseShadowColor shadowRimColor:c shadowSharpness formationId",
}


def light_field_names(cls: str) -> dict[int, str]:
    out = {}
    for f in LIGHT_FIELDS.get(cls, "").split():
        name, _, kind = f.partition(":")
        for sub in {"c": (".r", ".g", ".b", ".a"), "v": (".x", ".y", ".z")}.get(kind, ("",)):
            out[crc(name + sub)] = name + sub
    return out


def typetree_field_names(tt: dict) -> dict[int, str]:
    """A MonoBehaviour's animatable field paths (Unity binds "<field>" or "<field>.<x|y|z|w|r|g|b|a>") by CRC32."""
    out = {}

    def walk(v, path):
        if isinstance(v, dict):
            for k, x in v.items():
                walk(x, f"{path}.{k}" if path else k)
        elif isinstance(v, (int, float, bool)) and path:
            out[crc(path)] = path

    walk({k: v for k, v in tt.items() if not k.startswith("m_")}, "")
    return out


# Unity's own built-in assets (the Cube, Plane, Sphere … meshes at path ids 10202–10210): prefabs reference them in
# "Library/unity default resources", which ships with the engine, not in any bundle (気まぐれメルシィ's cube particles,
# 0585's 865 cubes; 47 MVs). The game's own copy, from its APK's data (docs/game-data.md's PJSK client dump), else a
# Unity 2022.3 editor's (the same meshes, 2026-12-22).
UNITY_DEFAULT_RESOURCES = [Path(p) for p in (os.environ.get("UNITY_DEFAULT_RESOURCES", ""),
                                             Path.home() / ".cache/sekai-re/scratch/apkdata/unity default resources",
                                             "/Applications/Unity/Unity.app/Contents/Resources/unity default resources") if p]


def texture_sampling(tt: dict, every: bool) -> dict:
    """A Texture2D's sampling as the player reads it: `sampler` its wrap modes (0 Repeat, 1 Clamp, 2 Mirror) and its
    filter mode where it's Point (0; Bilinear 1 and Trilinear 2 draw alike without mips), and `mipCount` 1 where it has
    no mip levels, so the player doesn't make any (397 of 400 sampled stage textures, 2026-12-22): the KTX2 path
    already samples those as stored, the WebP path generated mips and drew distant ones softer than the game. With
    every=False only what differs from Repeat / filtered / mipmapped is written."""
    ts = tt.get("m_TextureSettings", {})
    sampler = {"m_WrapU": ts.get("m_WrapU", 0), "m_WrapV": ts.get("m_WrapV", 0)}
    if not every and not any(sampler.values()):
        sampler = {}
    if ts.get("m_FilterMode", 1) == 0:
        sampler["m_FilterMode"] = 0
    out: dict = {"sampler": sampler} if sampler else {}
    if tt.get("m_MipCount", 1) <= 1:
        out["mipCount"] = 1
    return out


def load_env(files: list[Path]):
    """UnityPy over the bundles and Unity's built-in resources, so references into those resolve. Without a copy the
    export stops: one without the built-in meshes would overwrite good ones in the bucket (CLAUDE.md, "Workflow")."""
    for res in UNITY_DEFAULT_RESOURCES:
        if not res.is_file():
            continue
        plist = res.parent.parent / "Info.plist"  # (an editor's: its version)
        if plist.exists() and not plistlib.loads(plist.read_bytes()).get("CFBundleVersion", "").startswith("2022.3"):
            continue
        # (and its unity_builtin_extra beside it: the built-in shaders a bundle references, 0123's Mobile/Particles/Alpha
        # Blended at path id 10721)
        extra = res.with_name("unity_builtin_extra")
        return UnityPy.load(*map(str, [*files, res, *([extra] if extra.is_file() else [])]))
    raise SystemExit("Unity's built-in resources not found (the PJSK APK's 'unity default resources', or a Unity 2022.3 "
                     "editor's): set UNITY_DEFAULT_RESOURCES")


def closure(bundles: Path, names: list[str]) -> list[Path]:
    """The bundles and every dependency they name (as pjsk_fetch.py fetched them), local files only."""
    todo, seen, out = list(names), set(), []
    while todo:
        n = todo.pop(0)
        if n in seen:
            continue
        seen.add(n)
        p = bundles / n
        if not p.exists():
            print(f"  missing bundle {n} (fetch it with pjsk_fetch.py get)")
            continue
        out.append(p)
        todo += bundle_dependencies(p.read_bytes())
    return out


def pass_value(state: dict, key: str, floats: dict) -> float | None:
    """A pass state value, or the material property it's bound to."""
    v = state.get(key)
    if v is None:
        return None
    return float(floats.get(v["name"], v["val"])) if v["name"] != "<noninit>" else float(v["val"])


def r6(x: float) -> float:
    return float(f"{x:.6g}")


def curve_channels(ct: dict) -> list[dict]:
    """Each of a clip's curves, in binding order (streamed floats, streamed ints, dense, constant, as UA.decode_clip), as
    a channel of src/mv/stage/tracks.ts in clip seconds: a streamed curve's own cubic segments (from each key, f(dt) =
    ((a·dt + b)·dt + c)·dt + d; null for a flat one), an int curve's keys (stepped), a dense curve's frames (linear), a
    constant curve's value. The streamed data's leading -FLT_MAX key is dropped: the player holds the first key before
    it. (The ints went after the constants until 2026-12-22, which shifted every constant channel after them: 0585's
    monitor imageType read a constant's float bits, and fifteen MVs' CameraAdjustment targets NaNs.)"""
    mc = ct["m_MuscleClip"]
    data = mc["m_Clip"].get("data", mc["m_Clip"])
    sc, dc, cc = data["m_StreamedClip"], data["m_DenseClip"], data["m_ConstantClip"]
    out = []
    keys = UA._streamed_keys(sc["data"])
    for i in range(sc["curveCount"]):
        kt, co = keys.get(i, (np.zeros(1), np.zeros((1, 4))))
        keep = kt > -1e30
        keep[-1] = True
        kt, co = kt[keep], co[keep]
        out.append({"times": [r6(t) for t in kt], "values": [r6(c[3]) for c in co],
                    "coefficients": [None if not c[:3].any() else [r6(x) for x in c] for c in co]})
    # the int (discrete) curves (CameraAdjustment.target, LiveMonitor.imageType, …), right after the streamed floats as
    # the bindings list them (Unity 2022 StreamedClip `discreteCurveCount`; their bindings have isIntCurve)
    for kt, iv in UA.streamed_discrete(sc, keys):
        # the leading -FLT_MAX key dropped, as for the floats, unless it's the only one (an int held throughout)
        pairs = sorted(zip(kt.tolist(), iv.tolist()))
        pairs = [(max(t, 0.0), v) for t, v in pairs if t > -1e30] or [(0.0, pairs[-1][1])]
        out.append({"times": [r6(t) for t, _ in pairs], "values": [int(v) for _, v in pairs], "interpolation": "step"})
    n = dc["m_CurveCount"]
    if n:
        samples = np.asarray(dc["m_SampleArray"], float).reshape(dc["m_FrameCount"], n)
        ft = dc["m_BeginTime"] + np.arange(dc["m_FrameCount"]) / dc["m_SampleRate"]
        for k in range(n):
            out.append({"times": [r6(t) for t in ft], "values": [r6(v) for v in samples[:, k]], "interpolation": "linear",
                        "raw": samples[:, k].tolist()})
    for v in cc["data"]:
        out.append({"times": [0.0], "values": [r6(v)], "raw": [v]})
    return out


def as_int_channel(ch: dict) -> dict:
    """An int field's dense or constant curve: its floats hold the int's bits (0160's LiveMonitor imageType 2 reads as
    2.8e-45, so it played 0, the main camera's picture); stepped. The streamed discrete curves are ints already."""
    if ch.get("interpolation") == "step" or "raw" not in ch:
        return ch
    ints = [struct.unpack("<i", struct.pack("<f", v))[0] for v in ch["raw"]]
    return {"times": ch["times"], "values": ints, "interpolation": "step"}


def negated(ch: dict) -> dict:
    """A channel with its values negated (Unity -> glTF axes is a sign flip per component)."""
    return {**ch, "values": [-v for v in ch["values"]],
            **({"coefficients": [None if c is None else [-x for x in c] for c in ch["coefficients"]]} if "coefficients" in ch else {})}


def finite_time(v) -> float | None:
    return r6(v) if isinstance(v, (int, float)) and math.isfinite(v) and abs(v) < 1e6 else None


def camera_select_tracks(path: Path) -> list[dict]:
    """The stage timeline's StageObjDrawCameraSelectTracks: per track its name, muted flag and clips (start, duration,
    DisplayCameraLayerKinds 0 main camera only / 1 sub camera only / 2 both, ease and blend)."""
    env = UnityPy.load(str(path))
    objs = {o.path_id: o for o in env.objects}

    def script(tt: dict) -> str:
        o = objs.get(tt.get("m_Script", {}).get("m_PathID"))
        return o.read_typetree().get("m_ClassName", "") if o is not None else ""

    out = []
    for o in env.objects:
        if o.type.name != "MonoBehaviour":
            continue
        tt = o.read_typetree()
        if script(tt) != "StageObjDrawCameraSelectTrack":
            continue
        clips = []
        for c in tt.get("m_Clips", []):
            asset = objs.get(c["m_Asset"]["m_PathID"])
            if asset is None:
                continue
            e = {"start": r6(c["m_Start"]), "duration": r6(c["m_Duration"]),
                 "nativeLayerKind": int(asset.read_typetree().get("_displayCameraLayerKind", 2))}
            for k in ("EaseIn", "EaseOut", "BlendIn", "BlendOut"):
                v = c.get(f"m_{k}Duration", 0)
                if v and v > 0:
                    e[k[0].lower() + k[1:]] = r6(v)
            clips.append(e)
        out.append({"name": tt["m_Name"], "muted": bool(tt.get("m_Muted")), "clips": clips})
    return out


CONTROL_GROUP_TRACKS = {"ColorTrack": ("color", False), "IntensityTrack": ("intensity", False),
                        "MetaColorTrack": ("color", True), "MetaIntensityTrack": ("intensity", True)}


def control_group_sequence(s: dict) -> tuple[dict, list[str]]:
    """A ControlGroupSingleLayerSequence (its duration and processor: layerType, DefaultRange, ColorProcess /
    FloatProcess) as serialized, and what of it the player doesn't play (controllers.ts plays range All with no moving
    offset, a constant or a gradient (as serialized: MvEffects' gradientAt), no arranged or moving offsets: all the 58
    clips of the 7.2.0 MVs, 2026-12-26)."""
    p = s["processor"]
    rng, proc = dict(p["range"]), dict(p["process"])
    unplayed = []
    if rng.get("rangeType", 0) != 0:
        unplayed.append(f"rangeType {rng['rangeType']}")
    if rng.get("rangeOffsetType", 0) != 0:
        unplayed.append(f"rangeOffsetType {rng['rangeOffsetType']}")
    if proc.get("valueType", 0) != 0:
        unplayed.append("an intensity curve")
    if proc.get("arrangeOffset", 0) != 0:
        unplayed.append(f"arrangeOffset {proc['arrangeOffset']}")
    if proc.get("moveOffset", 0) != 0:
        unplayed.append(f"moveOffset {proc['moveOffset']}")
    for k in ("curve", "graph", "gradient"):  # (kept only where they're used: valueType 1, moveOffset 3, colorType 1)
        if k in proc and not (k == "curve" and proc.get("valueType") == 1 or k == "graph" and proc.get("moveOffset") == 3
                              or k == "gradient" and proc.get("colorType") == 1):
            del proc[k]
    return {"duration": r6(s["duration"]), "layerType": int(p.get("layerType", 0)), "range": rng, "process": proc}, unplayed


def control_group_tracks(path: Path, bound: dict[str, str], notes: list[str]) -> list[dict]:
    """The stage timeline's light control-group tracks (Sekai.Timeline.Common.ShaderProperty, 7.2.0 TypeDefIndex
    11338–11357: ColorTrack, IntensityTrack, MetaColorTrack, MetaIntensityTrack), played by src/mv/stage/controllers.ts.
    Each track's `target` is the control group its name binds (control_group_bindings; null: none, so the track does
    nothing), its own default (applied while no clip plays when isApplyDefault: ControlGroupMixerBehaviourBase
    .PrepareFrame, 0xA1DF4A8) and its clips (start, duration, ease / blend, the clip's default and its sequences as
    serialized; a *SequenceClip's list of sequences isn't played). `unplayed` says what the player leaves out; a muted
    track (or one under a muted group) is written with `muted` and not played."""
    env = UnityPy.load(str(path))
    objs = {o.path_id: o for o in env.objects}

    def script(tt: dict) -> str:
        o = objs.get(tt.get("m_Script", {}).get("m_PathID"))
        return o.read_typetree().get("m_ClassName", "") if o is not None else ""

    def value(v, prop: str):
        if prop == "color":
            v = v if isinstance(v, dict) else {}
            return [r6(v.get(c, 0)) for c in "rgba"]
        return r6(v) if isinstance(v, (int, float)) else 0.0

    out = []

    def walk(pid: int, muted: bool):
        tt = objs[pid].read_typetree()
        muted = muted or bool(tt.get("m_Muted"))
        kind = script(tt)
        if kind in CONTROL_GROUP_TRACKS:
            prop, meta = CONTROL_GROUP_TRACKS[kind]
            clips = []
            for c in tt.get("m_Clips", []):
                asset = objs.get(c["m_Asset"]["m_PathID"])
                if asset is None:
                    continue
                a = asset.read_typetree()
                seqs, unplayed = [], []
                for s in (a["sequences"] if "sequences" in a else [a["sequence"]]):
                    seq, why = control_group_sequence(s)
                    seqs.append(seq)
                    unplayed += why
                if "sequences" in a:
                    unplayed.append(f"a {script(a)} (a list of sequences)")
                e = {"start": r6(c["m_Start"]), "duration": r6(c["m_Duration"]), "applyDefault": bool(a.get("isApplyDefault")),
                     "default": value(a.get("defaultValue"), prop), "sequences": seqs}
                for k in ("EaseIn", "EaseOut", "BlendIn", "BlendOut"):
                    v = c.get(f"m_{k}Duration", 0)
                    if v and v > 0:
                        e[k[0].lower() + k[1:]] = r6(v)
                if unplayed:
                    e["unplayed"] = sorted(set(unplayed))
                clips.append(e)
            target = bound.get(tt["m_Name"])
            if muted:
                notes.append(f"stage: {kind} {tt['m_Name']!r} muted, left out")
            elif clips and target is None:
                notes.append(f"stage: {kind} {tt['m_Name']!r}: no active control group of that name, so it binds nothing")
            for e in clips:
                if target is not None and not muted and "unplayed" in e:
                    notes.append(f"stage: {kind} {tt['m_Name']!r} at {e['start']} s: not played ({', '.join(e['unplayed'])})")
            out.append({"name": tt["m_Name"], "property": prop, "meta": meta, "muted": muted, "target": target,
                        "applyDefault": bool(tt.get("isApplyDefault")), "default": value(tt.get("defaultValue"), prop),
                        "clips": clips})
        for ch in tt.get("m_Children", []):
            walk(ch["m_PathID"], muted)

    for o in env.objects:
        if o.type.name == "MonoBehaviour" and script(tt := o.read_typetree()) == "TimelineAsset":
            for t in tt["m_Tracks"]:
                walk(t["m_PathID"], False)
    return out


# WaterSurfaceClip's fields (TypeDefIndex 16025, 7.2.0 dump) -> the material properties WaterSurfaceController writes
# (WaterSurfacePropertyId's .cctor, 0x5194A90; its Update* methods): a Vector2 move speed into _MoveSpeedX / _MoveSpeedY
# (0x5193C8C), the wave noise size into _NoiseTex_ST as (x, y, 0, 0) (0x5193D7C), the bools as 0 / 1 floats (0x51941B8)
WATER_FIELDS = (
    ("_smoothness", "_Smoothness"), ("_distortionPower", "_DistortionPower"), ("_distortionDistance", "_DistortionDistance"),
    ("_waveMoveSpeed", ("_MoveSpeedX", "_MoveSpeedY")), ("_waveNoiseSize", "_NoiseTex_ST"), ("_normalNoiseSize", "_NormalNoiseSize"),
    ("_normalPower", "_NormalPower"), ("_brightness", "_Brightness"), ("_lightDir", "_LightDir"),
    ("_useSecondaryNormal", "_UseSecondaryNormal"), ("_usePolarUV", "_UsePolarUV"), ("_polarCenterPos", "_CenterPos"),
    ("_radialScale", "_RadialScale"), ("_radialSpreadSpeed", "_RadialSpreadSpeed"), ("_rotationSpeed", "_RotationSpeed"),
    ("_polarCenterMaskSize", "_PolarCenterMaskSize"), ("_polarCenterMaskFade", "_PolarCenterMaskFade"),
)
WATER_FPS = 30


def effect_reflection_tracks(path: Path, notes: list[str]) -> tuple[dict | None, list[dict]]:
    """The effect timeline's WaterSurfaceTrack, sampled, and its CharacterReflectionColorBlendTrack clips.

    WaterSurfaceMixerBehaviour.ProcessFrame (0x56BB8EC) takes the clip playing now (PlayableUtil.GetCurrentClipIndex;
    none: nothing is set, so the material keeps what it had) and ProcessWaterSurface (0x56BB96C) sets the controller's
    material from that clip alone, no mixing: _WaterSurfaceTime the director's time (UpdateTimerParameter), then each
    field's Reference*Blend at that time (BlendBase.CalcBlend, export_pjsk_mv_post.calc_blend) or ReferenceBoolParam.
    Written per frame at WATER_FPS: null before the first clip (the material's own values), the last frame's values held
    between clips (the scroll time stops there too). The colour blend clips (CharacterReflectionColorBlendClip: BlendMode
    None / Normal / Additive / Multiplication, BlendColor) are set on every dancer's and prop's caster pass while one
    plays (CharacterReflectionColorBlendMixerBehaviour.EnableProcess, 0x56A3C24)."""
    from export_pjsk_mv_post import as_list, calc_blend, is_blend  # (that module imports this one)

    env = UnityPy.load(str(path))
    objs = {o.path_id: o for o in env.objects}

    def script(tt: dict) -> str:
        o = objs.get(tt.get("m_Script", {}).get("m_PathID"))
        return o.read_typetree().get("m_ClassName", "") if o is not None else ""

    found: list[tuple[str, dict]] = []

    def walk(pid: int, muted: bool):
        tt = objs[pid].read_typetree()
        muted = muted or bool(tt.get("m_Muted"))
        kind = script(tt)
        if kind in ("WaterSurfaceTrack", "CharacterReflectionColorBlendTrack"):
            if muted:
                notes.append(f"effect: {kind} {tt['m_Name']!r} muted, left out")
            else:
                found.append((kind, tt))
        for ch in tt.get("m_Children", []):
            walk(ch["m_PathID"], muted)

    for o in env.objects:
        if o.type.name == "MonoBehaviour" and script(tt := o.read_typetree()) == "TimelineAsset":
            for t in tt["m_Tracks"]:
                walk(t["m_PathID"], False)

    def clips_of(tt: dict) -> list[tuple[dict, dict]]:
        out = []
        for c in tt.get("m_Clips", []):
            asset = objs.get(c["m_Asset"]["m_PathID"])
            if asset is not None:
                out.append((c, {k: v for k, v in asset.read_typetree().items() if not k.startswith("m_")}))
        return out

    blends = []
    for kind, tt in found:
        if kind != "CharacterReflectionColorBlendTrack":
            continue
        for c, p in clips_of(tt):
            blends.append({"start": r6(c["m_Start"]), "duration": r6(c["m_Duration"]), "mode": int(p.get("BlendMode", 0)),
                           "color": [r6(x) for x in as_list(p.get("BlendColor", {"r": 1, "g": 1, "b": 1, "a": 1}))]})
    waters = [tt for kind, tt in found if kind == "WaterSurfaceTrack"]
    if len(waters) > 1:
        notes.append(f"effect: {len(waters)} WaterSurfaceTracks, the first played")
    water = None
    clips = clips_of(waters[0]) if waters else []
    if clips:
        end = max(c["m_Start"] + c["m_Duration"] for c, _p in clips)
        frames = int(math.ceil(end * WATER_FPS)) + 1
        names = ["_WaterSurfaceTime"] + [n for _f, prop in WATER_FIELDS for n in (prop if isinstance(prop, tuple) else (prop,))]
        values: dict[str, list] = {n: [] for n in names}
        last: dict[str, object] | None = None
        for f in range(frames):
            t = f / WATER_FPS
            hit = next(((c, p) for c, p in clips if c["m_Start"] <= t < c["m_Start"] + c["m_Duration"]), None)
            if hit is not None:
                c, p = hit
                s, e = c["m_Start"], c["m_Start"] + c["m_Duration"]
                now: dict[str, object] = {"_WaterSurfaceTime": r6(t)}
                for field, prop in WATER_FIELDS:
                    q = p.get(field)
                    if q is None:
                        continue
                    v = calc_blend(q, s, e, t) if is_blend(q) else as_list(q.get("param", 0))
                    if isinstance(prop, tuple):
                        now[prop[0]], now[prop[1]] = v[0], v[1]
                    elif prop == "_NoiseTex_ST":
                        now[prop] = [v[0], v[1], 0, 0]
                    elif isinstance(v, bool):
                        now[prop] = int(v)
                    else:
                        now[prop] = v
                last = now
            for n in names:
                values[n].append(last.get(n) if last is not None else None)
        water = {"fps": WATER_FPS, "frames": frames, "clips": len(clips), "values": values}
    return water, blends


# the HeightFogController fields the player reads as its defaults (src/mv/stage/heightFog.ts)
FOG_DEFAULTS = (
    "fogIntensity", "fogAxisMode", "fogLayersMode", "distanceColorStart", "distanceColorEnd", "distanceColorDuo",
    "distanceStart", "distanceEnd", "heightStart", "heightEnd", "farDistanceHeight", "farDistanceOffset",
    "directionalIntensity", "useNoise", "noiseIntensity", "noiseMin", "noiseMax", "noiseScale", "noiseSpeed",
    "noiseDistanceEnd", "lockPositionAndScale", "renderPriority", "useDirectParams",
)


def height_fog(bundles: Path, mv: str, info: dict, notes: list[str]) -> dict | None:
    """The height fog (stage.json `heightFog`, src/mv/stage/heightFog.ts): the MV's own volume and its HeightFogTrack.

    MVDataLoader.LoadHeightFog (7.2.0, 0x56145D4) loads live_pv/model/height_fog/<mv> (AssetBundleNames
    .GetLiveHeightFogPath) when stageInfo.enableHeightFog: one GameObject, a MeshRenderer on Unity's built-in Cube and a
    HeightFogController, instantiated under the MV's root (its local transform kept) and Setup with the main camera and
    the directional light. The controller draws `Hidden/Sekai/Live/HeightFog` (the APK's asset pack) and, unless
    lockPositionAndScale, sits on the camera at scale 1 each LateUpdate (0xAEDDBF8). The stage timeline's HeightFogTrack
    (HeightFogMixerBehaviour): no clip with weight above 0 (PlayableUtil.GetCurrentClipIndex) sets the intensity to 0
    (DisablePostEffect); the strongest clip sets every field but the noise from its Reference*Blend / ReferenceEnumParam
    (BlendBase.CalcBlend over the clip's span, Mathf.Lerp clamped), its axisMode too (ProcessHeightFog, 0x56AB524).
    Written as the controller's fields (`controllerDefaults`), the cube in glTF axes, the transform and the clips with
    their parameters as serialized."""
    if not info.get("enableHeightFog"):
        return None
    p = bundles / f"live_pv/model/height_fog/{mv}"
    if not p.exists():
        notes.append(f"stageInfo.enableHeightFog but live_pv/model/height_fog/{mv} not fetched: no height fog")
        return None
    from UnityPy.helpers.MeshHelper import MeshHandler

    env = load_env([p])
    fog = None
    for o in env.objects:
        if o.type.name == "MonoBehaviour" and "default resources" not in o.assets_file.name:
            tt = o.read_typetree()
            if "fogAxisMode" in tt and "renderPriority" in tt:
                fog = tt
    if fog is None:
        notes.append(f"live_pv/model/height_fog/{mv}: no HeightFogController")
        return None
    if fog.get("fogMode") or fog.get("useDirectParams"):
        # (the preset day / night material blend and the inspector override: no MV in 7.2.0 uses either)
        notes.append(f"height fog: fogMode {fog.get('fogMode')}, useDirectParams {fog.get('useDirectParams')} not played")
    # (the controller's own GameObject: its Transform and MeshFilter)
    own = {c["component"]["m_PathID"] for o in env.objects if o.type.name == "GameObject"
           and o.path_id == fog["m_GameObject"]["m_PathID"] for c in o.read_typetree()["m_Component"]}
    tf = mesh = None
    for o in env.objects:
        if o.path_id in own and o.type.name == "Transform":
            tf = o.read_typetree()
        elif o.path_id in own and o.type.name == "MeshFilter":
            mesh = try_deref(o.read().m_Mesh)
    if tf is None or mesh is None:
        notes.append(f"live_pv/model/height_fog/{mv}: no HeightFog transform or mesh")
        return None
    h = MeshHandler(mesh.read())
    h.process()
    V = h.m_VertexCount
    pos = np.asarray(h.m_Vertices, np.float64).reshape(V, -1)[:, :3] * [-1, 1, 1]
    tris = np.asarray(h.get_triangles()[0], np.int64).reshape(-1, 3)[:, [0, 2, 1]]
    lp, lr, ls = tf["m_LocalPosition"], tf["m_LocalRotation"], tf["m_LocalScale"]
    tracks = []
    tl = bundles / f"live_pv/timeline/{mv}/stage"
    if tl.exists():
        te = UnityPy.load(str(tl))
        objs = {o.path_id: o for o in te.objects}

        def script(tt: dict) -> str:
            o = objs.get(tt.get("m_Script", {}).get("m_PathID"))
            return o.read_typetree().get("m_ClassName", "") if o is not None else ""

        def walk(pid: int, muted: bool):
            tt = objs[pid].read_typetree()
            muted = muted or bool(tt.get("m_Muted"))
            if script(tt) == "HeightFogTrack":
                clips = []
                for c in tt.get("m_Clips", []):
                    asset = objs.get(c["m_Asset"]["m_PathID"])
                    if asset is None:
                        continue
                    params = {k: v for k, v in asset.read_typetree().items() if not k.startswith("m_")}
                    e = {"start": r6(c["m_Start"]), "duration": r6(c["m_Duration"]), "parameters": params}
                    for k in ("EaseIn", "EaseOut", "BlendIn", "BlendOut"):
                        v = c.get(f"m_{k}Duration", 0)
                        if v and v > 0:
                            e[k[0].lower() + k[1:]] = r6(v)
                    clips.append(e)
                tracks.append({"name": tt["m_Name"], "muted": muted, "clips": clips})
            for ch in tt.get("m_Children", []):
                walk(ch["m_PathID"], muted)

        for o in te.objects:
            if o.type.name == "MonoBehaviour" and script(tt := o.read_typetree()) == "TimelineAsset":
                for t in tt["m_Tracks"]:
                    walk(t["m_PathID"], False)
    return {
        "enabled": True,
        "tracks": tracks,
        "controllerDefaults": {k: fog[k] for k in FOG_DEFAULTS if k in fog},
        "mesh": {"positions": [r6(x) for x in pos.reshape(-1)], "indices": [int(i) for i in tris.reshape(-1)]},
        "transform": {"position": [r6(-lp["x"]), r6(lp["y"]), r6(lp["z"])],
                      "rotation": [r6(lr["x"]), r6(-lr["y"]), r6(-lr["z"]), r6(lr["w"])],
                      "scale": [r6(ls["x"]), r6(ls["y"]), r6(ls["z"])]},
        "renderQueue": int(fog.get("renderPriority", 3001)),
    }


def timeline_tracks(path: Path, resolve, notes: list[str], label: str) -> list[dict]:
    """A timeline bundle's AnimationTracks as `pjsk-3d-stage/1` tracks: one entry per clip and bound property, with the
    TimelineClip's schedule (start, duration, clipIn, timeScale, extrapolation and its window, ease and blend) and the
    AnimationClip's curves as channels in glTF axes (src/mv/stage/tracks.ts). `resolve(track name, binding, script
    class)` gives (target, property) for a binding, or a reason it isn't played."""
    env = UnityPy.load(str(path))
    objs = {o.path_id: o for o in env.objects}

    def script(tt: dict) -> str:
        o = objs.get(tt.get("m_Script", {}).get("m_PathID"))
        return o.read_typetree().get("m_ClassName", "") if o is not None else ""

    out: list[dict] = []
    skipped: collections.Counter = collections.Counter()
    timelines = [tt for o in env.objects if o.type.name == "MonoBehaviour"
                 for tt in [o.read_typetree()] if script(tt) == "TimelineAsset"]

    def walk(pid: int, index: str, muted: bool = False, parent_anim: str | None = None):
        tr = objs[pid].read_typetree()
        kind, name = script(tr), tr["m_Name"]
        muted = muted or bool(tr.get("m_Muted"))  # a muted group mutes the tracks under it
        # an AnimationTrack's children are its override tracks ("Override 0"): bound with the parent's binding, layered
        # after it (Timeline: AnimationTrack.isSubTrack; 0001's 20 bindings, 2026-12-24); so the parent's clips first
        if kind == "AnimationTrack":
            bind_name = parent_anim or name
            own(tr, kind, bind_name, index, muted)
            for k, child in enumerate(tr.get("m_Children", [])):
                walk(child["m_PathID"], f"{index}.{k}", muted, bind_name)
            return
        for k, child in enumerate(tr.get("m_Children", [])):
            walk(child["m_PathID"], f"{index}.{k}", muted)
        own(tr, kind, name, index, muted)

    def own(tr: dict, kind: str, name: str, index: str, muted: bool):
        if kind != "AnimationTrack":
            # (StageObjDrawCameraSelectTracks, HeightFogTracks and the control-group tracks are read apart:
            # camera_select_tracks, height_fog, control_group_tracks)
            if kind not in ("GroupTrack", "StageObjDrawCameraSelectTrack", "HeightFogTrack", *CONTROL_GROUP_TRACKS):
                skipped[f"{kind} {name!r}"] += 1
            return
        if muted:
            notes.append(f"{label}: track {name!r} muted, left out")
            return
        if tr.get("m_InfiniteClip", {}).get("m_PathID"):
            notes.append(f"{label}: track {name!r} has an infinite clip (recorded on the track), left out")
        for c in tr.get("m_Clips", []):
            at = objs[c["m_Asset"]["m_PathID"]].read_typetree()
            clip = objs.get(at.get("m_Clip", {}).get("m_PathID"))
            if clip is None:
                continue
            ct = clip.read_typetree()
            chs = curve_channels(ct)
            mc = ct["m_MuscleClip"]
            sched = {
                "trackId": f"{label}:{index}", "clip": ct["m_Name"], "start": r6(c["m_Start"]), "duration": r6(c["m_Duration"]),
                "clipIn": r6(c["m_ClipIn"]), "timeScale": r6(c["m_TimeScale"]),
                "preExtrapolation": c["m_PreExtrapolationMode"], "postExtrapolation": c["m_PostExtrapolationMode"],
                "preExtrapolationTime": finite_time(c.get("m_PreExtrapolationTime")),
                "postExtrapolationTime": finite_time(c.get("m_PostExtrapolationTime")),
                "sampleDuration": r6(mc["m_StopTime"]), "sourceDuration": r6(mc["m_StopTime"] - mc["m_StartTime"]),
                "sourceLoop": bool(ct.get("m_AnimationClipSettings", {}).get("m_LoopTime")), "loopMode": at.get("m_Loop", 0),
            }
            for k in ("EaseIn", "EaseOut", "BlendIn", "BlendOut"):
                v = c.get(f"m_{k}Duration", 0)
                if v and v > 0:
                    sched[k[0].lower() + k[1:]] = r6(v)
            pos, rot = at.get("m_Position", {}), at.get("m_Rotation", {})
            offset = any(abs(pos.get(k, 0)) > 1e-6 for k in "xyz") or any(abs(rot.get(k, 0)) > 1e-6 for k in "xyz")
            i = 0
            for b in ct["m_ClipBindingConstant"]["genericBindings"]:
                n = TRANSFORM_CURVES.get(b["attribute"], 1) if b["typeID"] == TRANSFORM else 1
                these, i = chs[i:i + n], i + n
                if b.get("isIntCurve"):
                    these = [as_int_channel(c) for c in these]
                these = [{k: v for k, v in c.items() if k != "raw"} for c in these]
                cls = ""
                if b["typeID"] == BEHAVIOUR:
                    so = objs.get(b["script"]["m_PathID"])
                    cls = so.read_typetree().get("m_ClassName", "") if so is not None else ""
                r = resolve(name, b, cls)
                if isinstance(r, str):
                    skipped[r] += 1
                    continue
                target, prop = r
                if b["typeID"] == TRANSFORM:
                    if offset and b["path"] == 0:
                        notes.append(f"{label}: {ct['m_Name']} moves its root with a clip offset, not applied")
                    if b["attribute"] == 1:
                        these = [negated(these[0]), *these[1:]]
                    elif b["attribute"] == 2:
                        these = [these[0], negated(these[1]), negated(these[2]), these[3]]
                entry = {"target": target, "property": prop, **sched, "channels": these}
                if b["typeID"] == TRANSFORM and b["attribute"] == 4:
                    entry["eulerOrder"] = b["customType"] if 0 <= b.get("customType", -1) < 6 else EULER_ZXY
                out.append(entry)

    for tl in timelines:
        for k, t in enumerate(tl["m_Tracks"]):
            walk(t["m_PathID"], str(k))
    for why, n in sorted(skipped.items()):
        notes.append(f"{label}: {n} × {why}")
    return out


class MvStageExporter(StageExporter):
    def __init__(self, env, out_dir: Path, overrides: dict[str, object]):
        super().__init__("stage", env, [])
        self.out_dir = out_dir
        self.overrides = overrides  # texture name -> override Texture2D reader
        self.override_on = True  # off for the stage decorations (the base stage's override textures only: main)
        self.tex_files: dict[tuple, str] = {}
        self.ktx2 = True  # the stage writes KTX2 for its ASTC textures; the effects (subclass) don't
        self.keep_textures = False  # --keep-textures: texture files already written stand (texture_file)
        self.ktx2_jobs: list = []
        self.ktx2_of: dict[str, str] = {}
        self.mat_defs: dict[str, dict] = {}
        self.binding = "Stage"
        # per binding: CRC32 of a GameObject's path under the prefab root (an animation binding's path) -> its stageId
        self.paths: dict[str, dict[int, str]] = {}
        self.roots: dict[str, dict[str, str]] = {}
        self.node_materials: dict[str, list] = {}  # stageId -> its renderer's Material readers
        self.node_behaviours: dict[str, list] = {}  # stageId -> its MonoBehaviour readers
        # every GameObject's MonoBehaviours with its stageId and which of the GameObjects of that id it is (same-named
        # siblings share an id: 0368's 17 `White Star_edit_01` flares; node_behaviours keeps the last)
        self.behaviour_nodes: list[tuple[str, int, list]] = []
        self.sid_seen: collections.Counter = collections.Counter()
        self.go_sid: dict[tuple[str, int], str] = {}  # (serialized file, GameObject path id) -> its stageId
        self.mat_name: dict = {}  # Material reader key -> its stage.json name
        self.out.g.asset.generator = "hasu-web-reader export_pjsk_mv_stage.py (UnityPy)"

    # textures that hold data rather than colour stay lossless (the ColorMap shaders' colour strips scroll to pick a
    # light's colour, alpha maps and masks gate it)
    DATA_HINTS = ("colormap", "alpha", "mask", "ramp", "noise", "lut", "_nml", "normal", "dot")

    def texture_file(self, tex_reader) -> str | None:
        """A texture as tex/<name>.webp (quality 92, lossless for data textures, as export_costume.py; `exact` keeps the
        colour under transparent texels, which bilinear filtering at cut-out edges samples), and, for the
        stage's ASTC 6x6 textures (Unity format 50, the CDN's Android bundles), tex/<name>.ktx2 of the raw blocks
        (export_astc.py's route: rows bottom-up as Unity stores them; written by write_ktx2()). Returns the WebP's uri;
        ktx2_of maps it to the KTX2's."""
        tex = tex_reader.read()
        over = self.overrides.get(tex.m_Name) if self.override_on else None
        if over is not None:
            tex_reader, tex = over, over.read()
        key = ref_key(tex_reader)
        if key not in self.tex_files:
            # names unique without regard to case: macOS's file system doesn't tell tex_spotlight from tex_SpotLight
            # (In Case You're Gonna Jump has both), so one overwrote the other and the bucket got one of them
            taken = {v.lower() for v in self.tex_files.values()}
            stem, n = tex.m_Name, 1
            while f"{stem}.webp".lower() in taken:
                n += 1
                stem = f"{tex.m_Name}_{n}"
            astc = self.ktx2 and int(tex.m_TextureFormat) == 50
            webp, ktx2 = self.out_dir / "tex" / f"{stem}.webp", self.out_dir / "tex" / f"{stem}.ktx2"
            # (kept only where the file of that exact name is there)
            present = {p.name for p in (self.out_dir / "tex").iterdir()} if (self.out_dir / "tex").is_dir() else set()
            if self.keep_textures and webp.name in present and (not astc or ktx2.name in present):
                # --keep-textures: the files of an earlier export of the same MV stand (names are given in the same order)
                self.tex_files[key] = webp.name
                if astc:
                    self.ktx2_of[f"tex/{stem}.webp"] = f"tex/{stem}.ktx2"
                return f"tex/{webp.name}"
            try:
                img = tex.image
            except Exception as ex:  # noqa: BLE001
                self.notes.append(f"texture {tex.m_Name}: decode failed ({ex})")
                return None
            (self.out_dir / "tex").mkdir(parents=True, exist_ok=True)
            if any(h in tex.m_Name.lower() for h in self.DATA_HINTS):
                img.save(self.out_dir / "tex" / f"{stem}.webp", "WEBP", lossless=True, exact=True, method=4)
            else:
                img.save(self.out_dir / "tex" / f"{stem}.webp", "WEBP", quality=92, method=4, exact=True)
            self.tex_files[key] = f"{stem}.webp"
            if self.ktx2 and int(tex.m_TextureFormat) == 50:
                self.ktx2_jobs.append((stem, tex))
                self.ktx2_of[f"tex/{stem}.webp"] = f"tex/{stem}.ktx2"
        return f"tex/{self.tex_files[key]}"

    def write_ktx2(self) -> None:
        """The queued ASTC textures as KTX2 (scripts/ktx2_write.mjs, export_astc.py's writer), every mip level."""
        if not self.ktx2_jobs:
            return
        import tempfile  # noqa: PLC0415
        from export_astc import astc_levels  # noqa: PLC0415
        with tempfile.TemporaryDirectory(prefix="mv-ktx2-") as tmp:
            jobs = []
            for i, (stem, tex) in enumerate(self.ktx2_jobs):
                levels = astc_levels(bytes(tex.get_image_data()), tex.m_Width, tex.m_Height, max(1, tex.m_MipCount))
                paths = []
                for k, data in enumerate(levels):
                    p = Path(tmp) / f"{i}_{k}.bin"
                    p.write_bytes(data)
                    paths.append(str(p))
                jobs.append({"out": str(self.out_dir / "tex" / f"{stem}.ktx2"), "format": "astc6x6", "width": tex.m_Width,
                             "height": tex.m_Height, "levels": paths, "orientation": "ru"})
            (Path(tmp) / "jobs.json").write_text(json.dumps(jobs))
            import subprocess  # noqa: PLC0415
            subprocess.run(["node", str(Path(__file__).resolve().parent / "ktx2_write.mjs"), str(Path(tmp) / "jobs.json")], check=True)
        self.stats["ktx2 textures"] += len(self.ktx2_jobs)

    def material(self, mat_reader) -> int:
        key = (self.binding, ref_key(mat_reader))
        if key in self.materials:
            return self.materials[key]
        m = mat_reader.read()
        tt = mat_reader.read_typetree()
        props = tt.get("m_SavedProperties", {})
        floats = {k: float(v) for k, v in props.get("m_Floats", []) if math.isfinite(v)}
        colors = {k: [round(float(c[ch]), 6) for ch in "rgba"] for k, c in props.get("m_Colors", [])
                  if all(math.isfinite(c[ch]) for ch in "rgba")}
        sh = try_deref(m.m_Shader)
        shader, state = "", None
        if sh is not None:
            form = sh.read_typetree()["m_ParsedForm"]
            shader, state = form["m_Name"], forward_state(form)
        textures = {}
        for slot, env in m.m_SavedProperties.m_TexEnvs:
            tr = try_deref(env.m_Texture)
            if tr is None or tr.type.name != "Texture2D":
                continue
            uri = self.texture_file(tr)
            if uri:
                sc, of = env.m_Scale, env.m_Offset
                textures[slot] = {"uri": uri, "scale": [float(sc.x), float(sc.y)], "offset": [float(of.x), float(of.y)]}
                if uri in self.ktx2_of:
                    textures[slot]["ktx2"] = self.ktx2_of[uri]
                # the texture's wrap modes where they aren't Repeat (0): the light beams clamp (1), ラズベリー＊モンスター's
                # vignette mirrors (2) (of the override texture where one stands in, as texture_file writes)
                over = self.overrides.get(tr.read().m_Name) if self.override_on else None
                textures[slot].update(texture_sampling((over or tr).read_typetree(), every=False))
        # names aren't unique: KILLER's camera decoration has two camera_def materials, the pink card and a 64 × 64
        # black placeholder (the player matches materials by name)
        name, n = f"{self.binding}/{m.m_Name}", 1
        while name in self.mat_defs:
            n += 1
            name = f"{self.binding}/{m.m_Name}#{n}"
        d: dict = {"name": name, "shader": shader, "floats": floats, "colors": colors, "textures": textures}
        # the material's shader keywords (Unity 2022: m_ValidKeywords; m_ShaderKeywords before), which pick the program
        # variant: Particle/Uber-Transparent's BRIGHTNESS / SOFT / COLORMAP / APPLY_FOG, Brightness/Monitor's
        # _MANY_CHARACTER, LightMap-Reflection's _USE_PLANAR_REFLECTION
        keywords = tt.get("m_ValidKeywords") or str(tt.get("m_ShaderKeywords") or "").split()
        if keywords:
            d["keywords"] = sorted(set(keywords))
        queue = int(tt.get("m_CustomRenderQueue", -1))
        if state is not None:
            src, dst = pass_value(state["rtBlend0"], "srcBlend", floats), pass_value(state["rtBlend0"], "destBlend", floats)
            zw, zt, cull = pass_value(state, "zWrite", floats), pass_value(state, "zTest", floats), pass_value(state, "culling", floats)
            d["blend"] = {"src": int(src), "dst": int(dst)}
            d["transparent"] = not (src == 1 and dst == 0)
            d["additive"] = dst == 1
            d["depthWrite"] = bool(zw)
            d["depthTest"] = zt not in (0, 8)  # CompareFunction Disabled (CameraProp/Transparent's), Always
            d["side"] = {0: "double", 1: "back"}.get(int(cull), "front")  # CullMode Off, Front (draws back faces), Back
            if queue < 0:
                tags = dict(state.get("m_Tags", {}).get("tags", []))
                queue = {"Background": 1000, "Geometry": 2000, "AlphaTest": 2450, "Transparent": 3000, "Overlay": 4000}.get(
                    tags.get("QUEUE", "Geometry").split("+")[0], 2000)
        if "Cutout" in shader:
            d["alphaTest"] = float(floats.get("_Cutoff", 0.5))
        d["renderQueue"] = queue
        self.mat_defs[name] = d
        self.mat_name[(self.binding, ref_key(mat_reader))] = name
        gm = G.Material(name=name, doubleSided=d.get("side") == "double",
                        pbrMetallicRoughness=G.PbrMetallicRoughness(metallicFactor=0.0, roughnessFactor=1.0),
                        alphaMode="BLEND" if d.get("transparent") else "MASK" if "alphaTest" in d else "OPAQUE",
                        extras={"unityShader": shader})
        self.out.g.materials.append(gm)
        self.materials[key] = len(self.out.g.materials) - 1
        return self.materials[key]

    def prefab(self, root_t, binding: str, nodes: list, node_defs: list, go_comp: dict, trs: dict):
        """One prefab (stage or decoration) under the root node, as a node named after its binding."""
        self.binding = binding
        top = len(nodes)
        nodes.append(G.Node(name=binding, children=[], extras={"stageId": f"{binding}:"}))
        nodes[0].children.append(top)
        paths = self.paths.setdefault(binding, {})

        def visit(o, parent: int, path: str, rel: str | None):
            t = o.read()
            go = t.m_GameObject.read()
            here = f"{path}/{go.m_Name}" if path else go.m_Name
            sid = f"{binding}:{here}"
            self.go_sid[(o.assets_file.name, t.m_GameObject.m_PathID)] = sid
            # the animation binding's path: relative to the prefab root (the Animator the track is bound to)
            rel = "" if rel is None else f"{rel}/{go.m_Name}" if rel else go.m_Name
            paths[crc(rel)] = sid
            if rel == "":
                self.roots[binding] = {"": sid}
            i = len(nodes)
            node_of[o.path_id] = i
            node = G.Node(name=go.m_Name, children=[], extras={"stageId": sid})
            lp, lr, ls = t.m_LocalPosition, t.m_LocalRotation, t.m_LocalScale
            tt = UA.unity_to_gltf_t(np.array([lp.x, lp.y, lp.z], float))
            rr = UA.unity_to_gltf_q(np.array([lr.x, lr.y, lr.z, lr.w], float))
            rr /= np.linalg.norm(rr)
            ss = np.array([ls.x, ls.y, ls.z], float)
            if np.any(np.abs(tt) > 1e-9):
                node.translation = [float(x) for x in tt]
            if np.any(np.abs(rr - [0, 0, 0, 1]) > 1e-9):
                node.rotation = [float(x) for x in rr]
            if np.any(np.abs(ss - 1) > 1e-9):
                node.scale = [float(x) for x in ss]
            nodes.append(node)
            nodes[parent].children.append(i)
            nd = {"id": sid}
            if not go.m_IsActive:
                nd["active"] = False
            comp = go_comp.get(t.m_GameObject.m_PathID, {})
            mr_o, mf_o = comp.get("MeshRenderer"), comp.get("MeshFilter")
            if mr_o is not None and mf_o is not None:
                self.renderer(mr_o, mf_o, node, here, set(), [])
                if node.extras.get("rendererEnabled") is False:
                    nd["rendererEnabled"] = False
                self.node_materials[sid] = [m for m in (try_deref(p) for p in mr_o.read().m_Materials) if m is not None]
            smr_o = comp.get("SkinnedMeshRenderer")
            if smr_o is not None:
                pending_skins.append((smr_o, node, sid))
            if comp.get("MonoBehaviour"):
                self.node_behaviours[sid] = comp["MonoBehaviour"]
                self.behaviour_nodes.append((sid, self.sid_seen[sid], comp["MonoBehaviour"]))
            self.sid_seen[sid] += 1
            node_defs.append(nd)
            for c in t.m_Children:
                co = trs.get(c.m_PathID)
                if co is not None:
                    visit(co, i, here, rel)

        node_of: dict[int, int] = {}
        pending_skins: list = []
        visit(root_t, top, "", None)
        for smr_o, node, sid in pending_skins:
            if self.skinned(smr_o, node, node_of, nodes):
                self.node_materials[sid] = [m for m in (try_deref(p) for p in smr_o.read().m_Materials) if m is not None]
                if not smr_o.read_typetree().get("m_Enabled", 1):
                    next(d for d in node_defs if d["id"] == sid)["rendererEnabled"] = False

    def skinned(self, smr_o, node: G.Node, node_of: dict[int, int], nodes: list) -> bool:
        """A SkinnedMeshRenderer as a skinned glTF mesh on its node: its bones are the prefab's own nodes (their
        GameObjects, which the timelines move), the inverse bind matrices Unity's bind poses in glTF axes, four bone
        influences per vertex (one bone at weight 1 where the mesh stores no weights)."""
        r = smr_o.read()
        mesh_r = try_deref(r.m_Mesh)
        if mesh_r is None:
            return False
        bones = [node_of.get(b.m_PathID) for b in r.m_Bones]
        if not bones or any(b is None for b in bones):
            self.notes.append(f"{nodes[-1].name}: a skinned mesh whose bones aren't in the prefab, left out")
            return False
        mesh, h, tris = self.handler(mesh_r)
        subs = list(range(len(mesh.m_SubMeshes)))
        gm, n = self.primitive_set(mesh_r, subs, list(r.m_Materials))
        if gm is None:
            return False
        # the vertices primitive_set kept, in its order
        V = h.m_VertexCount
        used = np.unique(np.concatenate([
            (np.asarray(tris[k], np.int64).reshape(-1, 3) + int(getattr(mesh.m_SubMeshes[k], "baseVertex", 0) or 0)).reshape(-1)
            for k in subs if k < len(tris) and len(tris[k])]))
        if h.m_BoneWeights:
            w = np.asarray(h.m_BoneWeights, np.float64).reshape(V, -1)[:, :4]
            j = np.asarray(h.m_BoneIndices, np.int64).reshape(V, -1)[:, :4]
            if w.shape[1] < 4:
                w, j = np.pad(w, ((0, 0), (0, 4 - w.shape[1]))), np.pad(j, ((0, 0), (0, 4 - j.shape[1])))
            w = w / np.maximum(w.sum(axis=1, keepdims=True), 1e-9)
        else:
            j = np.zeros((V, 4), np.int64)
            if h.m_BoneIndices:
                j[:, 0] = np.asarray(h.m_BoneIndices, np.int64).reshape(V, -1)[:, 0]
            w = np.tile([1.0, 0.0, 0.0, 0.0], (V, 1))
        ja = self.out.accessor(j[used].astype(np.uint16), 5123, "VEC4", 34962)
        wa = self.out.accessor(w[used], 5126, "VEC4", 34962)
        for prim in gm.primitives:
            prim.attributes.JOINTS_0, prim.attributes.WEIGHTS_0 = ja, wa
        mirror = np.diag([-1.0, 1.0, 1.0, 1.0])
        ibm = []
        for m in mesh.m_BindPose:
            u = np.array([[getattr(m, f"e{r_}{c}") for c in range(4)] for r_ in range(4)], np.float64)
            ibm.append((mirror @ u @ mirror).T.reshape(16))
        self.out.g.skins.append(G.Skin(joints=bones, inverseBindMatrices=self.out.accessor(np.array(ibm), 5126, "MAT4")))
        self.out.g.meshes.append(gm)
        node.mesh = len(self.out.g.meshes) - 1
        node.skin = len(self.out.g.skins) - 1
        self.stats["skinned meshes"] += 1
        self.stats["triangles"] += n
        return True

    def resolve_stage(self, track: str, b: dict, cls: str):
        """(target stageId, property) of a stage timeline binding: a track is named after the prefab it's bound to
        (Stage, StageDecoration<n>, CameraDecoration), the binding's path hash is a GameObject under that prefab's root."""
        paths = self.paths.get(track)
        if paths is None:
            return f"track {track!r}: no such prefab exported"
        sid = paths.get(b["path"])
        if sid is None:
            return f"{track}: a path not in the prefab"
        ty, a = b["typeID"], b["attribute"]
        if ty == GAMEOBJECT and a == M_ISACTIVE:
            return sid, "active"
        if ty == TRANSFORM and a in TRANSFORM_PROPS:
            return sid, TRANSFORM_PROPS[a]
        if ty in (RENDERER, SKINNED, ANY_RENDERER) and a == M_ENABLED:
            return sid, "rendererEnabled"
        if ty in (RENDERER, SKINNED, ANY_RENDERER):
            # a material property: (CRC32(name) & 0x0FFFFFFF) | component << 28, r..a = 4..7, x..w = 0..3
            h, comp = a & 0x0FFFFFFF, a >> 28
            for m in self.node_materials.get(sid, []):
                props = m.read_typetree()["m_SavedProperties"]
                for name, _ in props.get("m_Colors", []):
                    if crc(name) & 0x0FFFFFFF == h:
                        return sid, f"material.{name}.{'xyzwrgba'[comp]}" if comp < 8 else f"material.{name}"
                for name, _ in props.get("m_Floats", []):
                    if crc(name) & 0x0FFFFFFF == h:
                        return sid, f"material.{name}"
                for name, _ in props.get("m_TexEnvs", []):
                    if crc(f"{name}_ST") & 0x0FFFFFFF == h and comp < 4:
                        return sid, f"material.{name}_ST.{'xyzw'[comp]}"
            return f"{track}: a material property not on the renderer's materials"
        if ty == BEHAVIOUR:
            # the component the binding names (its script class): a node can carry several (LookAtAxis beside a
            # ShaderProperty), and only the controllers' and monitors' own switches are `behaviourEnabled`
            if a == M_ENABLED:
                if cls and cls not in ("ShaderProperty", "ShaderPropertyGroup", "LiveMonitor"):
                    return sid, f"{cls}.enabled"
                return sid, "behaviourEnabled"
            for mb in self.node_behaviours.get(sid, []):
                if cls:
                    try:
                        if mb.read().m_Script.read().m_ClassName != cls:
                            continue
                    except Exception:  # noqa: BLE001
                        pass
                tt = mb.read_typetree()
                name = typetree_field_names(tt).get(a)
                if name:
                    return sid, name
            return f"{track}: a {cls or 'MonoBehaviour'} field not on the node's components"
        return f"{track}: typeID {ty}"


    def monitors(self, tracks: list[dict]) -> list[dict]:
        """stage.json `monitors`: each LiveMonitor component (Sekai.LiveMonitor) with its node, its settings (imageType 0
        the main camera's picture, 1 the sub camera's, 2 its own texture as a tileX × tileY sheet; brightness, fade,
        colours, intensity), the renderer's material slots on a Monitor shader, and the indices of the tracks that
        animate its fields."""
        out = []
        for sid, mbs in self.node_behaviours.items():
            for mb in mbs:
                if mb.read().m_Script.read().m_ClassName != "LiveMonitor":
                    continue
                tt = mb.read_typetree()
                controls = {k: v for k, v in tt.items() if not k.startswith("m_")}
                fields = set(typetree_field_names(tt).values()) | {"behaviourEnabled"}
                mats = self.node_materials.get(sid, [])
                binding = sid.split(":", 1)[0]
                slots = [{"slot": i, "material": self.mat_name.get((binding, ref_key(m)))} for i, m in enumerate(mats)
                         if "Monitor" in (self.shader_of(m) or "")]
                out.append({"node": sid, "enabled": bool(tt.get("m_Enabled", 1)), "imageType": controls.get("imageType", 0),
                            "materialSlots": [x for x in slots if x["material"]], "controls": controls,
                            "controlTracks": [i for i, t in enumerate(tracks) if t["target"] == sid and t["property"] in fields]})
        return out

    CONTROLLER_CLASSES = ("ShaderProperty", "ShaderPropertyGroup", "LookAtAxis", "ShaderPropertyControlGroup",
                          "ShaderPropertyMetaControlGroup")

    def controllers(self) -> list[dict]:
        """stage.json `controllers` (src/mv/stage/controllers.ts): the light components on stage nodes (Sekai.Core, 7.2.0
        dump.cs) with their serialized fields: ShaderProperty's color, intensity and autoDisableRenderer (it sets its
        renderer's `_Color` to color × intensity), ShaderPropertyGroup's properties (the ShaderProperty components it
        drives, as their nodes), color, intensity, overrideColor and overrideIntensity, and LookAtAxis's axis. Their
        timeline tracks are among `tracks` (target the node, property the field: `color.r`, `intensity`, …).
        ShaderPropertyControlGroup and ShaderPropertyMetaControlGroup (ControlGroupBase) carry `groupTargets`, their
        GameObjects in order (null where one isn't exported, so the indexes hold): a member's ShaderProperty, or for a meta
        group its ShaderPropertyControlGroup (GetProperty / GetControlGroup, 0x5619D4C / 0x561A440: GetComponent on the
        index-th target). Their tracks are `controlGroupTracks` (control_group_tracks)."""
        by_ref: dict[tuple, str] = {}
        found: list[tuple[str, str, object]] = []
        for sid, mbs in self.node_behaviours.items():
            for mb in mbs:
                try:
                    cls = mb.read().m_Script.read().m_ClassName
                except Exception:  # noqa: BLE001
                    continue
                by_ref[(mb.assets_file.name, mb.path_id)] = sid
                if cls in self.CONTROLLER_CLASSES:
                    found.append((sid, cls, mb))
        out = []
        for sid, cls, mb in found:
            tt = mb.read_typetree()
            p: dict = {}
            if "color" in tt:
                p["color"] = {k: tt["color"][k] for k in "rgba"}
            for k in ("intensity", "autoDisableRenderer", "overrideColor", "overrideIntensity", "axis"):
                if k in tt:
                    p[k] = tt[k]
            entry = {"node": sid, "name": cls, "class": cls, "enabled": bool(tt.get("m_Enabled", 1)), "parameters": p}
            if cls == "ShaderPropertyGroup":
                props = [by_ref.get((mb.assets_file.name, r["m_PathID"])) for r in tt.get("properties") or [] if not r.get("m_FileID")]
                entry["references"] = {"properties": [x for x in props if x]}
            elif "groupTargets" in tt:
                entry["references"] = {"groupTargets": [
                    None if r.get("m_FileID") else self.go_sid.get((mb.assets_file.name, r["m_PathID"]))
                    for r in tt["groupTargets"] or []]}
            out.append(entry)
        return out

    def control_group_bindings(self, node_defs: list[dict]) -> dict[str, str]:
        """Track name -> the stage node of the control group it binds, as StageNode.OnLoad binds them (7.2.0,
        BindControlGroup 0x52A1608): the base stage's, then each decoration's GetComponentsInChildren<ControlGroupBase>()
        (active GameObjects only: no includeInactive) go into the timeline's binding dictionary under the GameObject's name,
        a later one over an earlier one. 0404's and 0422's `Base_A_FlareLight` are inactive in their prefabs, so their
        tracks bind nothing."""
        inactive = {d["id"] for d in node_defs if d.get("active") is False}

        def active(sid: str) -> bool:
            binding, _, path = sid.partition(":")
            parts = path.split("/")
            return not any(f"{binding}:{'/'.join(parts[:i + 1])}" in inactive for i in range(len(parts)))

        out: dict[str, str] = {}
        for sid, _nth, mbs in self.behaviour_nodes:
            for mb in mbs:
                try:
                    cls = mb.read().m_Script.read().m_ClassName
                except Exception:  # noqa: BLE001
                    continue
                if cls in ("ShaderPropertyControlGroup", "ShaderPropertyMetaControlGroup") and active(sid):
                    out[sid.split(":", 1)[1].rsplit("/", 1)[-1]] = sid
        return out

    def camera_select_controllers(self) -> dict[str, str]:
        """Track name -> the stage node its StageObjDrawCameraSelectController is on, as StageNode.OnLoad binds them
        (2026-12-22, 0x52a0f90): per stage decoration, GetComponentsInChildren<StageObjDrawCameraSelectController>(true)
        (depth first, inactive ones too: this exporter's visit order) puts the i-th under "StageObjDrawCameraSelectTrack"
        + i in the timeline's binding dictionary, a later decoration's over an earlier one's."""
        out: dict[str, str] = {}
        counts: collections.Counter = collections.Counter()
        for sid, mbs in self.node_behaviours.items():
            binding = sid.split(":", 1)[0]
            if not binding.startswith("StageDecoration"):
                continue
            for mb in mbs:
                try:
                    cls = mb.read().m_Script.read().m_ClassName
                except Exception:  # noqa: BLE001
                    continue
                if cls == "StageObjDrawCameraSelectController":
                    out[f"StageObjDrawCameraSelectTrack{counts[binding]}"] = sid
                    counts[binding] += 1
        return out

    def components(self) -> list[dict]:
        """stage.json `components`: the CopyTransforms on stage nodes (TypeDefIndex 15802): Setup finds the GameObject
        named `parentNodeName` (GameObject.Find: the rigs' `mainCam` / `subCam`, or a stage node such as `ChessBG`), and
        LateUpdate puts the node at its world position and rotation each frame (SetPositionAndRotation). Setup takes the
        serialized `target` over the name when it's set (none is, 2026-12-26: written as `target` for check_mv_coverage.py
        to flag). 83 under the `decoration` roots the game loads, in 24 decorations (30 MVs with Henceforth's cut-ins); the
        bundles' 8 others are on their spare root prefabs (2026-12-26 survey)."""
        out = []
        for sid, mbs in self.node_behaviours.items():
            for mb in mbs:
                try:
                    cls = mb.read().m_Script.read().m_ClassName
                except Exception:  # noqa: BLE001
                    continue
                if cls != "CopyTransform":
                    continue
                tt = mb.read_typetree()
                params = {"parentNodeName": tt.get("parentNodeName", "")}
                if (tt.get("target") or {}).get("m_PathID"):
                    params["target"] = True
                out.append({"node": sid, "class": cls, "enabled": bool(tt.get("m_Enabled", 1)), "parameters": params})
        return out

    def behaviours_of(self, cls_name: str):
        """(stageId, typetree) of each MonoBehaviour of class `cls_name` on the exported nodes."""
        for sid, mbs in self.node_behaviours.items():
            for mb in mbs:
                try:
                    cls = mb.read().m_Script.read().m_ClassName
                except Exception:  # noqa: BLE001
                    continue
                if cls == cls_name:
                    yield sid, mb.read_typetree()

    def planar_reflections(self, node_defs: list[dict]) -> list[dict]:
        """stage.json `planarReflection`: each PlanarReflection component (TypeDefIndex 11375, 7.2.0 dump) with its node and
        the renderers its Start (0x5193460) collects: GetComponentsInChildren<Renderer>() of its transform (itself and the
        objects under it that are active). Its Update (0x5193748) hands its transform and that list to
        PlanarReflectionPass each frame: the mirror plane goes through the transform's position, normal its up, and the
        listed meshes are drawn into the reflection's stencil with that transform (Execute, 0xAEEE2AC). 4 PlanarReflection
        components in 3 MVs' decorations (0484, 0510, 0600; 2026-12-22)."""
        inactive = {d["id"] for d in node_defs if d.get("active") is False}
        out = []
        for sid, tt in self.behaviours_of("PlanarReflection"):
            def shown(m: str, sid: str = sid) -> bool:
                rest = m[len(sid):].strip("/")
                parts = rest.split("/") if rest else []
                return not any(f"{sid}/{'/'.join(parts[:i + 1])}" in inactive for i in range(len(parts)))
            meshes = [m for m in self.node_materials if (m == sid or m.startswith(f"{sid}/")) and shown(m)]
            out.append({"node": sid, "enabled": bool(tt.get("m_Enabled", 1)), "meshes": meshes})
        return out

    def lens_flares(self, enabled: bool) -> dict:
        """stage.json `lensFlares` (src/mv/stage/lensFlares.ts): the LensFlareSettings components (Sekai.Rendering, 7.2.0
        TypeDefIndex 26446; in the MVs' own stage decorations, 1 to 50 each in the 14 song MVs with stageInfo.enableLensFlare,
        2026-12-25) with their serialized fields (`defaults`: scale, brightness, tint, the distance / angle / off-screen
        falloffs and the edge and centre boosts; `elements`: the ProFlare elements and their sub-elements), and the atlases
        they draw from (ProFlareAtlas: its texture and each element's UV rect, Unity's bottom-up UVs; the one MegaAtlas of
        live_pv/model/sekai_lens_flare/presets/mega_presets/mega_atlas). A flare's GameObject carries the ShaderProperty that
        tints it (LensFlareSettings.SetControlGroupParams(color, intensity), 0xAEE0F8C): `controlBinding`. Their timeline
        fields (globalScale, globalBrightness, globalTintColor.*) are among `tracks`. Not exported: the LensFlareManager's
        own sizes (its prefab, LoadLensFlareManager, isn't in the CDN's bundles: the player's 48 flares × 32 elements)."""
        atlases: dict[tuple, dict] = {}
        settings = []
        for sid, nth, mbs in self.behaviour_nodes:
            classes: dict[str, list] = collections.defaultdict(list)
            for mb in mbs:
                try:
                    classes[mb.read().m_Script.read().m_ClassName].append(mb)
                except Exception:  # noqa: BLE001
                    continue
            # (a GameObject can carry several: 0368's stage_20 lights)
            for mb in classes.get("LensFlareSettings", []):
                self._lens_flare(sid, nth if self.sid_seen[sid] > 1 else None, mb, "ShaderProperty" in classes, atlases, settings)
        return {"enabled": enabled and bool(settings), "atlases": list(atlases.values()), "settings": settings}

    def _lens_flare(self, sid: str, nth: int | None, mb, controlled: bool, atlases: dict, settings: list) -> None:
        """One LensFlareSettings as a `lensFlares.settings` entry (its atlas added to `atlases` once; `nodeIndex` which of
        the nodes sharing its stageId, in the glTF's order, where several do)."""
        tt = mb.read_typetree()
        atlas_o = try_deref(mb.read().flareAtlas)
        if atlas_o is None:
            self.notes.append(f"lens flare {sid}: its atlas isn't loaded")
            return
        key = ref_key(atlas_o)
        if key not in atlases:
            at = atlas_o.read_typetree()
            tex = try_deref(atlas_o.read().texture)
            uri = self.texture_file(tex) if tex is not None else None
            if uri is None:
                self.notes.append(f"lens flare atlas {key}: no texture")
                return
            atlases[key] = {"id": str(len(atlases)), "texture": {"uri": uri, **texture_sampling(tex.read_typetree(), True)},
                            "elementsList": [{"name": e.get("name"), "UV": e["UV"]} for e in at.get("elementsList", [])]}
        defaults = {k: v for k, v in tt.items() if not k.startswith("m_") and k not in ("flareAtlas", "elements")}
        elements = [{k: v for k, v in e.items() if k not in ("flare", "flareAtlas")} for e in tt.get("elements", [])]
        entry = {"node": sid, **({"nodeIndex": nth} if nth is not None else {}), "atlas": atlases[key]["id"],
                 "enabled": bool(tt.get("m_Enabled", 1)), "defaults": defaults, "elements": elements}
        if controlled:
            entry["controlBinding"] = {"node": sid}
        settings.append(entry)

    @staticmethod
    def shader_of(mat_reader) -> str | None:
        sh = try_deref(mat_reader.read().m_Shader)
        return sh.read_typetree()["m_ParsedForm"]["m_Name"] if sh is not None else None


def resolve_light(track: str, b: dict, cls: str):
    """(target, property) of a light timeline binding: the target is the track's name (AmbientLight, DirectionalLight,
    Character<n>AmbientLight, Character<n>RimLight, …), the property its own Transform's or its component's field."""
    if b["path"] != 0:
        return f"{track}: a child object"
    # one target whatever the track is called (GlobalSettings in 210 MVs, SekaiGlobalSettings in one)
    if cls == "SekaiGlobalSettings":
        track = "GlobalSettings"
    ty, a = b["typeID"], b["attribute"]
    if ty == TRANSFORM and a in TRANSFORM_PROPS:
        return track, TRANSFORM_PROPS[a]
    if ty == BEHAVIOUR:
        if a == M_ENABLED:
            return track, f"{cls}.enabled" if cls else "behaviourEnabled"
        name = light_field_names(cls).get(a)
        return (track, name) if name else f"{track}: a {cls} field not in LIGHT_FIELDS"
    return f"{track}: typeID {ty}"


ADJUSTMENT_FIELDS = {crc(n): n for n in ("target", "secondTarget", "targetLerp", "defaultHeight", "secondDefaultHeight")}


def resolve_camera_adjustment(track: str, b: dict, cls: str):
    """(target, property) of a camera timeline binding on the camera rig's CameraAdjustment (Sekai.Core, 7.2.0
    dump.cs): target `MainCameraAdjustment` or, on the SubCamera track, `SubCameraAdjustment`; property its field
    (target, secondTarget, targetLerp, defaultHeight, secondDefaultHeight) or `enabled`. The camera clips themselves are
    sampled in Unity (pjsk_mv_export.py); these aren't."""
    if b["typeID"] != BEHAVIOUR or cls != "CameraAdjustment" or b["path"] != 0:
        return "camera: not a CameraAdjustment field"
    name = "enabled" if b["attribute"] == M_ENABLED else ADJUSTMENT_FIELDS.get(b["attribute"])
    if not name:
        return "camera: a CameraAdjustment field not in ADJUSTMENT_FIELDS"
    return ("SubCameraAdjustment" if track == "SubCamera" else "MainCameraAdjustment"), name


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--bundles", type=Path, required=True)
    ap.add_argument("--mv", required=True)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--keep-textures", action="store_true",
                    help="keep texture files an earlier export of this MV wrote (stage.json and stage.glb only)")
    a = ap.parse_args()
    mv = f"{int(a.mv):04d}"
    data = None
    env0 = UnityPy.load(str(a.bundles / f"live_pv/mv_data/{mv}"))
    for o in env0.objects:
        if o.type.name == "MonoBehaviour":
            tt = o.read_typetree()
            if "stageInfo" in tt:
                data = tt
    if data is None:
        raise SystemExit(f"no MusicVideoData in live_pv/mv_data/{mv}")
    info = data["stageInfo"]
    stage_name = f"live_pv/model/stage/{info['id']:04d}"
    decos = [f"live_pv/model/stage_decoration/{d['id']:04d}" for d in info.get("stageDecorationInfos", [])]
    override = f"live_pv/model/stage_override_texture/{mv}" if info.get("overrideTexture") else None
    camera_deco = f"live_pv/model/camera_decoration/{mv}" if data.get("cameraInfo", {}).get("hasCameraDecoration") else None
    names = [stage_name, *decos, *([override] if override else []), *([camera_deco] if camera_deco else [])]
    missing = [n for n in [stage_name, *decos] if not (a.bundles / n).exists()]
    if missing:
        raise SystemExit(f"MV {mv}: fetch {' '.join(missing)} first (pjsk_fetch.py get)")
    files = closure(a.bundles, names)
    env = load_env(files)
    print(f"MV {mv}: stage {info['id']}, decorations {[d['id'] for d in info.get('stageDecorationInfos', [])]}, "
          f"override textures {bool(override)}; {len(files)} bundles")

    def objects_of(bundle: str):
        """The objects of one bundle in the combined environment: those in its serialized files (CAB-…)."""
        f = env.files.get(str(a.bundles / bundle))
        cabs = set(getattr(f, "files", {}) or {})
        return [o for o in env.objects if o.assets_file.name in cabs]

    overrides = {}
    if override:
        for o in objects_of(override):
            if o.type.name == "Texture2D":
                overrides[o.read().m_Name] = o
    a.out.mkdir(parents=True, exist_ok=True)
    ex = MvStageExporter(env, a.out, overrides)
    ex.keep_textures = a.keep_textures
    g = ex.out.g
    g.samplers = [G.Sampler(magFilter=9729, minFilter=9987, wrapS=10497, wrapT=10497)]
    nodes = [G.Node(name="stage", children=[])]
    node_defs: list[dict] = []
    prefabs = [("Stage", stage_name), *[(f"StageDecoration{i}", d) for i, d in enumerate(decos)],
               *([("CameraDecoration", camera_deco)] if camera_deco else [])]
    for binding, bundle in prefabs:
        # the MV's override textures go on the base stage (and stageInfo.additionalStageDecorationInfos, which no MV in
        # our data has), not on stageInfo.stageDecorationInfos: StageNode.OnLoad (7.2.0, 0x52A0464) calls
        # OverrideStageTextures on LoadBaseStage's stage and on the additional decorations only. Henceforth's sea
        # decoration took stage 16's night-hall atlas from them by name. (The camera decoration keeps them: not checked.)
        ex.override_on = not binding.startswith("StageDecoration")
        objs = objects_of(bundle)
        if not objs:
            print(f"  {bundle}: no objects found (bundle missing?)")
            continue
        by_type = collections.defaultdict(list)
        for o in objs:
            by_type[o.type.name].append(o)
        go_comp = collections.defaultdict(dict)
        for t in ("MeshRenderer", "MeshFilter", "SkinnedMeshRenderer"):
            for o in by_type[t]:
                go_comp[o.read().m_GameObject.m_PathID][t] = o
        for o in by_type["MonoBehaviour"]:
            go_comp[o.read_typetree()["m_GameObject"]["m_PathID"]].setdefault("MonoBehaviour", []).append(o)
        trs = {o.path_id: o for o in by_type["Transform"]}
        roots = [o for o in by_type["Transform"] if not o.read().m_Father.m_PathID]
        # the prefab's own root: `stage` / `decoration` (a stage bundle also holds stage_vr; a camera decoration bundle
        # its FBX's import, `stage_21_0474_Cinema`, on URP Lit placeholder materials)
        want = "stage" if binding == "Stage" else "decoration"
        root = next((o for o in roots if o.read().m_GameObject.read().m_Name == want), roots[0] if roots else None)
        if root is None:
            continue
        ex.prefab(root, binding, nodes, node_defs, go_comp, trs)
    g.nodes = nodes
    g.scenes = [G.Scene(name="stage", nodes=[0])]
    g.scene = 0
    ex.out.save(a.out / "stage.glb")
    ex.write_ktx2()
    # the stage and light timelines (live_pv/timeline/<mv>/stage, /light)
    tracks, light_tracks = [], []
    for part, resolve, dest in (("stage", ex.resolve_stage, tracks), ("light", resolve_light, light_tracks)):
        p = a.bundles / f"live_pv/timeline/{mv}/{part}"
        if p.exists():
            dest += timeline_tracks(p, resolve, ex.notes, part)
        else:
            ex.notes.append(f"no {part} timeline (live_pv/timeline/{mv}/{part} not fetched)")
    # the camera rig's height adjustment for the dancer it frames (CameraAdjustment; the player's mvCamera.ts)
    p = a.bundles / f"live_pv/timeline/{mv}/camera"
    adjustment = timeline_tracks(p, resolve_camera_adjustment, [], "camera") if p.exists() else []
    report = {"mv": mv, "stage": info["id"], "decorations": [d["id"] for d in info.get("stageDecorationInfos", [])],
              "cameraDecoration": bool(camera_deco), "nodes": len(nodes), "materials": len(ex.mat_defs),
              "textures": len(ex.tex_files), "tracks": len(tracks), "lightTracks": len(light_tracks),
              "overrideTextures": sorted(overrides), "stats": dict(ex.stats), "notes": ex.notes}
    monitors = ex.monitors(tracks)
    report["monitors"] = len(monitors)
    lens_flares = ex.lens_flares(bool(info.get("enableLensFlare")))
    report["lensFlares"] = len(lens_flares["settings"])
    # the light control groups' tracks (ColorTrack / IntensityTrack, Meta*), which colour and switch the lights and the
    # flares under those groups (#575)
    p = a.bundles / f"live_pv/timeline/{mv}/stage"
    cg_tracks = control_group_tracks(p, ex.control_group_bindings(node_defs), ex.notes) if p.exists() else []
    played = [t for t in cg_tracks if t["target"] and not t["muted"]]
    report["controlGroupTracks"] = sum(1 for t in played if t["clips"])
    # a flare under a group whose clips use what the player doesn't play would shine with the wrong colour: those MVs'
    # flares are written switched off, with why (docs/pjsk-mv.md, "Lens flares")
    unplayed = sorted({w for t in played for c in t["clips"] for w in c.get("unplayed", [])})
    if lens_flares["settings"] and unplayed:
        lens_flares["enabled"] = False
        lens_flares["held"] = f"the stage timeline's control-group clips use {', '.join(unplayed)}, which isn't played"
        ex.notes.append(f"lens flares written switched off: {lens_flares['held']}")
    controllers = ex.controllers()
    components = ex.components()
    # which cameras draw the StageObjDrawCameraSelect nodes (the mixer: the strongest clip's kind, Both with none)
    camera_visibility = []
    p = a.bundles / f"live_pv/timeline/{mv}/stage"
    bound = ex.camera_select_controllers()
    for tr in camera_select_tracks(p) if p.exists() else []:
        sid = bound.get(tr["name"])
        if sid is None:
            ex.notes.append(f"stage: camera select track {tr['name']!r}: no controller to bind")
            continue
        camera_visibility.append({"target": {"kind": "node", "node": sid}, "defaultMode": 2,
                                  "schedules": [{**c, "muted": tr["muted"]} for c in tr["clips"]]})
    report["controllers"] = dict(collections.Counter(c["class"] for c in controllers))
    # the planar floor reflection (stageInfo.enablePlanarReflection): the mirror and its floor meshes, the water surface's
    # material values, the dancers' reflection colour blend (src/mv/stage/planarReflection.ts)
    planar = ex.planar_reflections(node_defs)
    p = a.bundles / f"live_pv/timeline/{mv}/effect"
    water, color_blend = effect_reflection_tracks(p, ex.notes) if p.exists() else (None, [])
    if water is not None:
        controllers_w = [sid for sid, tt in ex.behaviours_of("WaterSurfaceController") if tt.get("m_Enabled", 1)]
        if controllers_w:
            # (the track's binding is the stage's controller: one per MV, 2026-12-22)
            if len(controllers_w) > 1:
                ex.notes.append(f"{len(controllers_w)} WaterSurfaceControllers, the track bound to the first")
            water = {"node": controllers_w[0], **water}
        else:
            ex.notes.append("a WaterSurfaceTrack but no WaterSurfaceController on the stage: left out")
            water = None
    report["planarReflection"] = len(planar)
    report["waterSurface"] = water["clips"] if water else 0
    report["reflectionColorBlend"] = len(color_blend)
    fog = height_fog(a.bundles, mv, info, ex.notes)
    report["heightFog"] = sum(len(t["clips"]) for t in fog["tracks"]) if fog else None
    # (written even when empty: the player tells a stage exported before 2026-12-22 by its absence)
    extra: dict = {"planarReflection": planar}
    if lens_flares["settings"]:
        extra["lensFlares"] = lens_flares
    if cg_tracks:
        extra["controlGroupTracks"] = cg_tracks
    if fog:
        extra["heightFog"] = fog
    if water:
        extra["waterSurface"] = water
    if color_blend:
        extra["reflectionColorBlend"] = color_blend
    stage = {"format": FORMAT, "materials": ex.mat_defs, "nodes": node_defs, "roots": ex.roots, "tracks": tracks,
             "monitors": monitors, "controllers": controllers, "components": components, "cameraVisibility": camera_visibility, "cameraAdjustment": adjustment,
             "lightTracks": light_tracks, **extra, "stageInfo": info, "report": report}
    (a.out / "stage.json").write_text(json.dumps(stage, ensure_ascii=False, separators=(",", ":")))
    print(json.dumps(report, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
