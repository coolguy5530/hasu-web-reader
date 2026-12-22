#!/usr/bin/env python3
"""Export a Project Sekai MV's post effects from the game's bundles (docs/pjsk-mv.md, "The post effects") into the shape
the ported post player reads (`pjsk-mv-post/1`, src/mv/stage/MvPost.ts):

  <out>/post.json      fps, tracks (one per post-effect track and clip parameter: its value per frame, null where no
                       clip plays, and the clips' weights), the LUTs, the mesh flare textures, MusicVideoData.postEffectInfo
  <out>/post/lut_*.bin the LutClips' Texture3Ds, raw: RGBA8 (16 × 16 × 16), or RGBA16F half floats (32 × 32 × 32,
                       graphics format 48: 10 MVs, e.g. 0402); MvPost.ts tells them apart by size
  <out>/post/*.webp    the mesh flare textures (lossless) (live_pv/model/mesh_flare_para/textures/<mv>: MeshFlareParaTexData's three)

From the camera timeline (live_pv/timeline/<mv>/camera): every track whose class ends in "Track" except Animation, Group
and Marker tracks. A clip's parameters are the game's Sekai.Timeline.Common types: a BlendBase<T> (blendType,
blendCurve, beginValue, endValue) is BlendBase.CalcBlend (RVA 0xA034CDC, 7.2.0 dump): Const (0) gives beginValue; Blend
(1) maps the song time to 0–1 over the clip, through blendCurve (Unity's AnimationCurve.Evaluate; an empty curve
evaluates to 0) and lerps begin to end. A ParamBase<T> ({param}) is its value. Colours are [r, g, b, a], vectors
[x, y(, z)]. Each track drives only the parameter its m_ParamType names (main()).

  uv run --group pjsk python -I scripts/export_pjsk_mv_post.py --bundles <bundles> --mv 474 \\
      --out <public/assets/pjsk/mv/0474/stage>
"""
from __future__ import annotations

import argparse
import json
import math
import sys
import warnings
from pathlib import Path

import UnityPy

sys.path.insert(0, str(Path(__file__).resolve().parent))
UnityPy.config.FALLBACK_UNITY_VERSION = "2022.3.52f1"  # PJSK strips the version from bundle headers
warnings.filterwarnings("ignore", module="UnityPy")

from export_pjsk_mv_stage import r6  # noqa: E402

FORMAT = "pjsk-mv-post/1"
FPS = 30
SKIP = {"AnimationTrack", "GroupTrack", "MarkerTrack", "ActivationTrack", "SignalTrack"}


def bezier(a: float, b: float, c: float, d: float, u: float) -> float:
    v = 1 - u
    return v * v * v * a + 3 * v * v * u * b + 3 * v * u * u * c + u * u * u * d


def curve_eval(curve: dict, t: float) -> float:
    """Unity's AnimationCurve.Evaluate: Hermite keys (weighted tangents as Bézier handles where a key says so),
    clamped at the ends, stepped where a slope is infinite; 0 for a curve without keys."""
    keys = curve.get("m_Curve", [])
    if not keys:
        return 0.0
    if t <= keys[0]["time"]:
        return keys[0]["value"]
    if t >= keys[-1]["time"]:
        return keys[-1]["value"]
    i = max(k for k in range(len(keys) - 1) if keys[k]["time"] <= t)
    a, b = keys[i], keys[i + 1]
    span = b["time"] - a["time"]
    out_s, in_s = a.get("outSlope", 0.0), b.get("inSlope", 0.0)
    if span <= 0 or not math.isfinite(out_s) or not math.isfinite(in_s):
        return a["value"]
    out_w = (a.get("weightedMode", 0) & 2) != 0
    in_w = (b.get("weightedMode", 0) & 1) != 0
    wa = min(max(a.get("outWeight", 1 / 3), 0), 1) if out_w else 1 / 3
    wb = min(max(b.get("inWeight", 1 / 3), 0), 1) if in_w else 1 / 3
    p, q = a["value"] + out_s * span * wa, b["value"] - in_s * span * wb
    x = (t - a["time"]) / span
    u = x
    if out_w or in_w:
        lo, hi = 0.0, 1.0
        for _ in range(32):  # solve x(u) = x on the weighted Bézier's time axis
            u = (lo + hi) / 2
            if bezier(0, wa, 1 - wb, 1, u) < x:
                lo = u
            else:
                hi = u
    return bezier(a["value"], p, q, b["value"], u)


def as_list(v):
    if isinstance(v, dict):
        keys = [k for k in ("r", "g", "b", "a") if k in v] or [k for k in ("x", "y", "z", "w") if k in v]
        return [float(v[k]) for k in keys]
    if isinstance(v, bool):
        return int(v)
    return v


def calc_blend(p: dict, start: float, end: float, t: float):
    """BlendBase<T>.CalcBlend at song time t."""
    begin, finish = as_list(p["beginValue"]), as_list(p["endValue"])
    if not p.get("blendType") or end - start <= 1e-6:
        return begin
    u = (t - start) / (end - start)
    if p.get("blendCurve") is not None:
        u = curve_eval(p["blendCurve"], u)
    if isinstance(begin, list):
        return [r6(x + (y - x) * u) for x, y in zip(begin, finish)]
    return r6(begin + (finish - begin) * u)


def is_blend(v) -> bool:
    return isinstance(v, dict) and "beginValue" in v and "endValue" in v


def is_param(v) -> bool:
    return isinstance(v, dict) and set(v) == {"param"}


def clip_weight(c: dict, t: float) -> float:
    """A clip's mix weight at t (ease / blend in and out, as Unity's TimelineClip)."""
    local, d = t - c["m_Start"], c["m_Duration"]
    rin = max(c.get("m_EaseInDuration", 0) or 0, c.get("m_BlendInDuration", 0) or 0)
    rout = max(c.get("m_EaseOutDuration", 0) or 0, c.get("m_BlendOutDuration", 0) or 0)
    w = 1.0
    if rin > 0 and local < rin:
        w = min(w, max(0.0, local / rin))
    if rout > 0 and local > d - rout:
        w = min(w, max(0.0, (d - local) / rout))
    return w


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--bundles", type=Path, required=True)
    ap.add_argument("--mv", required=True)
    ap.add_argument("--out", type=Path, required=True)
    a = ap.parse_args()
    mv = f"{int(a.mv):04d}"
    cam = a.bundles / f"live_pv/timeline/{mv}/camera"
    if not cam.exists():
        raise SystemExit(f"MV {mv}: fetch live_pv/timeline/{mv}/camera first")
    env = UnityPy.load(str(cam))
    objs = {o.path_id: o for o in env.objects}

    def script(tt: dict) -> str:
        o = objs.get(tt.get("m_Script", {}).get("m_PathID"))
        return o.read_typetree().get("m_ClassName", "") if o is not None else ""

    timeline = next(tt for o in env.objects if o.type.name == "MonoBehaviour"
                    for tt in [o.read_typetree()] if script(tt) == "TimelineAsset")
    # the post tracks, in timeline order (a later track of a class overrides an earlier one, as the player applies them)
    found: list[tuple[str, dict, bool]] = []

    def walk(pid: int, muted: bool):
        tt = objs[pid].read_typetree()
        muted = muted or bool(tt.get("m_Muted"))
        kind = script(tt)
        if kind.endswith("Track") and kind not in SKIP:
            found.append((kind, tt, muted))
        for ch in tt.get("m_Children", []):
            walk(ch["m_PathID"], muted)

    for t in timeline["m_Tracks"]:
        walk(t["m_PathID"], False)

    ends = [c["m_Start"] + c["m_Duration"] for _k, tt, _m in found for c in tt.get("m_Clips", [])]
    frames = int(math.ceil(max(ends, default=0) * FPS)) + 1
    times = [f / FPS for f in range(frames)]
    post_dir = a.out / "post"
    post_dir.mkdir(parents=True, exist_ok=True)
    tracks, luts, notes, bad_luts = [], {}, [], set()
    noise_textures: dict[str, dict] = {}

    def noise_track(kind: str, clips: list, muted: bool) -> None:
        """ScreenDistortion's noise texture: per frame the playing clip's (its id, `noiseTexture`), each texture once as
        post/noise_<name>.webp with its wrap and filter modes (`distortionTextures`)."""
        values = []
        for t in times:
            v = None
            for c, p in clips:
                if c["m_Start"] <= t < c["m_Start"] + c["m_Duration"]:
                    tex = objs.get((p.get("noiseTexture") or {}).get("m_PathID"))
                    if tex is None or tex.type.name != "Texture2D":
                        continue
                    key = str(tex.path_id)
                    if key not in noise_textures:
                        t2 = tex.read()
                        ts = tex.read_typetree().get("m_TextureSettings", {})
                        uri = f"post/noise_{t2.m_Name}_{key}.webp"  # (the id: two textures can share a name)
                        t2.image.save(a.out / uri, "WEBP", lossless=True, exact=True, method=4)
                        noise_textures[key] = {"id": key, "uri": uri, "wrapU": ts.get("m_WrapU", 0), "wrapV": ts.get("m_WrapV", 0),
                                               "filterMode": ts.get("m_FilterMode", 1)}
                    v = key
            values.append(v)
        tracks.append({"class": kind, "property": "noiseTexture", "muted": muted, "interpolation": "step", "values": values})

    for kind, tt, muted in found:
        clips = []
        for c in tt.get("m_Clips", []):
            asset = objs.get(c["m_Asset"]["m_PathID"])
            if asset is not None:
                clips.append((c, {k: v for k, v in asset.read_typetree().items() if not k.startswith("m_")}))
        if not clips:
            continue
        if kind == "LutTrack":
            # per frame the playing clips' LUTs, the latest first (front), each with its weight
            values = []
            for t in times:
                live = sorted((x for x in clips if x[0]["m_Start"] <= t < x[0]["m_Start"] + x[0]["m_Duration"]),
                              key=lambda x: -x[0]["m_Start"])
                entries = []
                for c, p in live[:2]:
                    tpl = p.get("template", {})
                    tex = objs.get(tpl.get("texture3D", {}).get("m_PathID"))
                    if tex is None:
                        continue
                    key = str(tex.path_id)
                    if key in bad_luts:
                        continue
                    if key not in luts:
                        ttx = tex.read_typetree()
                        raw = ttx.get("image data") or b""
                        raw = raw.encode("latin-1") if isinstance(raw, str) else bytes(raw)
                        texels = ttx["m_Width"] * ttx["m_Height"] * ttx["m_Depth"]
                        # GraphicsFormat 48 R16G16B16A16_SFloat (32³ LUTs), else RGBA8 by size
                        lut_format = "rgba16f" if ttx.get("m_Format") == 48 and len(raw) == texels * 8 else "rgba8" if len(raw) == texels * 4 else None
                        if lut_format is None:
                            # streamed (m_StreamData), or neither RGBA8 nor RGBA16F: noted once, left out
                            why = "streamed data" if ttx.get("m_StreamData", {}).get("path") else f"{len(raw)} bytes, format {ttx.get('m_Format')}"
                            notes.append(f"LUT {ttx['m_Name']}: {why}, not exported")
                            bad_luts.add(key)
                            continue
                        name = f"post/lut_{ttx['m_Name']}.bin"
                        (a.out / name).write_bytes(raw)
                        luts[key] = {"id": key, "width": ttx["m_Width"], "height": ttx["m_Height"], "depth": ttx["m_Depth"],
                                     "format": lut_format, "raw": name}
                    entries.append({"textureId": key, "isWholeLut": bool(tpl.get("isWholeLut", 1)),
                                    "lutPosition": as_list(tpl.get("lutPosition", {"x": 0, "y": 0})),
                                    "nonLutPosition": as_list(tpl.get("nonLutPosition", {"x": 0, "y": 0})),
                                    "weight": r6(clip_weight(c, t))})
                values.append(entries or None)
            tracks.append({"class": kind, "property": "template", "muted": muted, "values": values})
            continue
        props = [k for k, v in clips[0][1].items() if is_blend(v) or is_param(v)]
        # a post track drives one parameter of its clips: PostEffectTrackBase.m_ParamType, the class's <X>ParamType
        # enum, whose values follow the clip's fields in order (LegacyBloom: NewBloomBlend, Intensity, Scatter; SekaiDof,
        # LightOverlay, FadeOut, SaturationBlur alike). DirectionalBlur's two types cover the directionalBlur* and
        # radialBlur* fields; a class with one type (Vignette's Default) or none (MeshFlarePara) drives them all.
        # Three classes' enums aren't one per field (the 7.2.0 dump, 2026-12-22): IncidentLight's is which of three lights
        # the track drives (IncidentLightOrder) and ChromaticAberration's a mode (FullScreen: the _offset fields; Lateral:
        # the _scale ones), so each drives all its clip's fields; ScreenDistortion's Intensity / Scale / Offset are one
        # field each and its Texture the noise ones (useNoiseTexture, noiseTexture, noiseTextureScale, noiseUVScrollSpeed).
        # (Taken as field indices until then: the incident light never drew, the fringe was red only, the noise grey.)
        param_type = tt.get("m_ParamType")
        if kind == "DirectionalBlurTrack" and param_type is not None:
            props = [k for k in props if k.startswith(("directionalBlur", "radialBlur")[param_type])]
        elif kind in ("IncidentLightTrack", "ChromaticAberrationTrack"):
            pass
        elif kind == "ScreenDistortionTrack" and param_type is not None:
            props = [k for k in props if k in (["intensity"], ["scale"], ["offset"],
                                               ["useNoiseTexture", "noiseTextureScale", "noiseUVScrollSpeed"])[param_type]]
            if param_type == 3:
                noise_track(kind, clips, muted)
        elif param_type is not None and kind != "VignetteTrack" and len(props) > 1:
            if param_type >= len(props):
                notes.append(f"{kind}: m_ParamType {param_type} past its {len(props)} fields, left out")
                continue
            props = [props[param_type]]
        for prop in props:
            values, weights = [], []
            for t in times:
                v, w = None, 0.0
                for c, p in clips:
                    s, e = c["m_Start"], c["m_Start"] + c["m_Duration"]
                    if s <= t < e and prop in p:
                        q = p[prop]
                        v = calc_blend(q, s, e, t) if is_blend(q) else as_list(q["param"])
                        w = clip_weight(c, t)
                values.append(v)
                weights.append(r6(w))
            tr = {"class": kind, "property": prop, "muted": muted, "interpolation": "linear" if is_blend(clips[0][1][prop]) else "step",
                  "values": values, "weights": weights}
            if kind == "MeshFlareParaTrack":
                tr["meshFlareOrder"] = tt.get("_meshFlareParaOrder", 0)
            if kind in ("DirectionalBlurTrack", "IncidentLightTrack", "ChromaticAberrationTrack") and param_type is not None:
                tr["paramType"] = param_type
            tracks.append(tr)

    # the mesh flare textures: MeshFlareParaTexData's three, by order
    flares = []
    fb = a.bundles / f"live_pv/model/mesh_flare_para/textures/{mv}"
    if fb.exists():
        fenv = UnityPy.load(str(fb))
        fobjs = {o.path_id: o for o in fenv.objects}
        for o in fenv.objects:
            if o.type.name == "MonoBehaviour" and "_texture2Ds" in (tt := o.read_typetree()):
                for order, p in enumerate(tt["_texture2Ds"]):
                    tex = fobjs.get(p["m_PathID"])
                    if tex is None:
                        continue
                    t = tex.read()
                    name = f"post/flare_{order}_{t.m_Name}.webp"
                    t.image.save(a.out / name, "WEBP", lossless=True, exact=True, method=4)
                    flares.append({"id": f"{order}:{t.m_Name}", "order": order, "uri": name})
    elif any(k == "MeshFlareParaTrack" for k, _t, _m in found):
        notes.append(f"no live_pv/model/mesh_flare_para/textures/{mv} (pjsk_fetch.py get it): flares drawn without texture")

    info = {}
    for o in UnityPy.load(str(a.bundles / f"live_pv/mv_data/{mv}")).objects:
        if o.type.name == "MonoBehaviour" and "postEffectInfo" in (tt := o.read_typetree()):
            info = tt["postEffectInfo"]
    orders = sorted({t.get("meshFlareOrder") for t in tracks if "meshFlareOrder" in t})
    data = {"format": FORMAT, "fps": FPS, "tracks": tracks, "luts": list(luts.values()), "meshFlareTextures": flares,
            "distortionTextures": list(noise_textures.values()),
            "postEffectInfo": info, "report": {"mv": mv, "frames": frames, "tracks": len(tracks), "luts": len(luts),
                                               "meshFlareOrders": orders, "notes": notes}}
    (a.out / "post.json").write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")))
    print(json.dumps(data["report"], ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
