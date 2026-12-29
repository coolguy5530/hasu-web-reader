#!/usr/bin/env python3
"""Check that the MV player handles every value the exports hold (docs/pjsk-mv.md, "The field-by-field audit").

The audit of 2026-12-22 found values the exporters wrote that the player read wrongly or not at all (Mirror wrap modes
drawn as Repeat in 59 MVs, the fog in 212, foreground blur off in 211, ...), because nothing compared the two. This
lists, for the enum-like fields of pjsk/mv/<id>/{mv.json, stage/stage.json, stage/post.json, effects/effects.json,
items/stage.json, penlight/penlight.json}, each value present with how many MVs carry it, sorted into:
  handled  the player does what the game does with it
  gap      known not to be (a short note; docs/followups.md, "MV field audit")
  NEW      neither: a value the player has never been checked against; the check fails (exit 1)
and adds up the exporters' own report notes (the bindings and fields they left out), so a dropped field shows across
all MVs instead of in one file nobody opens. Update HANDLED / GAPS with the player.

  uv run python -I scripts/check_mv_coverage.py [<pjsk/mv dir>] [--mv 0001 ...]
"""
from __future__ import annotations
import argparse
import collections
import gzip
import json
import re
import sys
from pathlib import Path

STORE = Path(__file__).resolve().parents[1] / "public" / "assets" / "pjsk" / "mv"
MAIN_STORE = Path.home() / "github" / "hasu-web-reader" / "public" / "assets" / "pjsk" / "mv"

# Shaders: the player's material paths (MvEnvironment's lightKind / fogKind / stageMaterial, MvEffects' effectMaterial)
SHADERS_HANDLED = re.compile(r"^Sekai/Live/(Stage/(LightMap|LightMap-Cutout|LightMap-Transparent|LightMap-Reflection|LightMap-Emission"
                             r"|ColorMap|Texture)|Brightness/(Add|Billboard-Add|Billboard-Transparent|ColorMap|ColorMap-Add|LightMap|Monitor"
                             r"|RimDark-Add|RimDark-Transparent|SphereMap|Transparent)|Default/(Add|ColorMap-Add|ColorMap-Add-Smoke"
                             r"|ColorMap-Smoke|Soft-Transparent|Texture|Transparent)|Flare/ColorMap-Add|Particle/(ColorMap-Transparent"
                             r"|Mesh/Brightness/Add|Mesh/Texture|Uber-Brightness|Uber-Opaque|Uber-Transparent)|CameraProp/(Default"
                             r"|DefaultTransparentAdd|Transparent|TransparentPure)|Character/Toon|Specular/Transparent)$|^Sekai/Particles/(Additive|Additive\+AlphaBlend|AlphaBlended)$"
                             r"|^Universal Render Pipeline/Lit$|^Sprites/Default$|^Sekai/Live/Default/ColorMap-Mask-Distortion$"
                             # (2026-12-24, docs/pjsk-mv.md "Shaders … settled": exact, or URP never draws them)
                             r"|^Sekai/RankLive/UI/AlphaClip$|^Mobile/Particles/Multiply$|^Standard$"
                             r"|^Universal Render Pipeline/Particles/Unlit$|^Particles/Standard Unlit$|^Sandbox/Standard$"
                             r"|^Unlit/Texture$|^Unlit/Transparent Cutout$|^Mobile/Particles/Alpha Blended$|^Sekai/Unlit/TextureColor$")
SHADER_GAPS = {
    "Sekai/Live/Character/Toon-v3": "a prop on the character shader: drawn as the stage's plain material",
    "": "shader not resolved (unity_builtin_extra or an unfetched bundle): drawn opaque",
}
# Material keywords (m_ValidKeywords): Particle/Uber-*'s variants, the stage's
# (_USE_PLANAR_REFLECTION: the planar floor reflection, stage/planarReflection.ts, 2026-12-22)
# (_MANY_CHARACTER: Brightness/Monitor's picture over _BgTex by its alpha, MvEnvironment's monitorShader, 2026-12-22)
# (the URP / Standard surface keywords: their shaders' uses are settled above)
KEYWORDS_HANDLED = {"BRIGHTNESS", "SOFT", "COLORMAP", "APPLY_FOG", "_USE_OVERLAY_FLIPBOOK", "_USE_PLANAR_REFLECTION", "_MANY_CHARACTER",
                    "_SURFACE_TYPE_TRANSPARENT", "_ALPHABLEND_ON", "_ALPHAPREMULTIPLY_ON",
                    # (the Uber shaders write their depth-of-field CoC only with it; every CALC_DEPTH material writes depth,
                    # which the player's depth of field reads, and the others' programs write CoC × _ZWrite: 2026-12-24)
                    "CALC_DEPTH"}
KEYWORD_GAPS = {
    "_ENABLE_SPECULAR": "character-shader prop keyword (props drawn with the stage's plain material)",
    "_LAMBERT": "character-shader prop keyword (props drawn with the stage's plain material)",
}
# Texture wrap modes (Unity TextureWrapMode; unityWrap)
WRAP_HANDLED = {0, 1, 2, 3}
# Light timeline (target.property with digits as #): MvEnvironment's AMBIENT, characterLight, lightPlans
# (the ambient colour's alpha: the programs read _SekaiAmbientLightColor.xyz only)
LIGHT_HANDLED = re.compile(r"^(AmbientLight\.(ambientColor\.[rgba]|intensity|glowIntensity)|GlobalSettings\.(intensity|fogColor\.[rgba]|fogStart|fogEnd)"
                           r"|DirectionalLight\.quaternion|Character#AmbientLight(_insert| \(#\))?\.(ambientColor\.[rgba]|intensity|outlineColor\.[rgba]|outlineBlending)"
                           r"|Character#RimLight(_insert)?\.(rimColor\.[rgba]|shadowRimColor\.[rgba]|range|edgeSmoothness|emission|lightInfluence"
                           r"|isUseShadowColor|shadowSharpness|rimDirectionVector\.[xyz]|quaternion|directionMode))$")
LIGHT_GAPS = re.compile(r"\.(enabled|position|scale)$|^DirectionalLight\.|^SekaiGlobalCharacterShadowLight\.|specularColor|formationId|RimLight\.intensity")
# Stage tracks' properties (MvEnvironment's KIND, monitors, controllers, lens flares, material channels)
STAGE_HANDLED = {"position", "quaternion", "scale", "active", "visible", "rendererEnabled", "imageType", "brightness", "fade", "fadeColor",
                 "baseColor", "color", "fps", "tileX", "tileY", "overrideColor", "overrideIntensity", "intensity", "globalTintColor",
                 "globalScale", "material._Color", "material._MainTex_ST", "material._LightMapTex_ST", "material._ColorTex_ST",
                 "material._Intensity",
                 # the monitors' clip-set properties and transforms, LightMap-Emission's range, UV rotation, CopyTransform's
                 # switch (2026-12-22, MvEnvironment)
                 "material._SubTex_ST", "material._BgTex_ST", "material._Brightness", "material._Fade", "material._FadeColor",
                 "material._BaseColor", "material._LightIntensityMax", "material._LightIntensityMin", "material._RotateTheta",
                 "material._RotateOffset", "CopyTransform.enabled"}
STAGE_GAPS = {"behaviourEnabled": "MusicItemModel / component enabled", "MusicItemModel.enabled": "a prop's model switched off (its Item active track hides it too)", "autoDisableRenderer": "controllers' renderer switch",
              "_formationId": "", "LensFlareSettings.enabled": "", "CameraDecoration.enabled": "", 
              "LookAtAxis.enabled": ""}
STAGE_MATERIAL_GAP = "material channel the player doesn't apply"
# The planar floor reflection (stage/planarReflection.ts): (stageInfo.enablePlanarReflection, enabled PlanarReflection
# components; "no key" an export from before 2026-12-22, whose floor the player draws opaque); with the flag and none
# (ルーマー [0490]) the floors read the cleared target. Two at once: the game's pass takes one transform, the player the first.
PLANAR_HANDLED = {(0, 0), (1, 0), (1, 1)}
# Penlights (penlight/penlight.json, stage/penlights.ts, 2026-12-25): the shader, the timeline's properties on the keys
# and the root (PenlightParameter, PenlightColor, PenlightAnimationKey fields; the root's transform and switches)
PENLIGHT_SHADERS = {"Sekai/Live/Brightness/FixedPenlight"}
PENLIGHT_HANDLED = {"weight", "color", "armPitch", "armRoll", "handPitch", "handRoll", "yawOffset", "elbowPosition", "centerPosition",
                    "armRandomness", "handRandomness", "yawRandomness", "armLength", "handLength", "viewThreshold", "bloomIntensity",
                    "BloomSatMultiplier", "consolidationRateY", "position", "quaternion", "scale", "rendererEnabled"}
PENLIGHT_GAPS = {"enabled": "PenlightParameter switched off (0610: with its renderer, so nothing shows)",
                 "active": "a key's GameObject switched (Update reads the component either way)"}
# Post tracks (MvPost)
POST_HANDLED = {"ChromaticAberrationTrack", "DirectionalBlurTrack", "FadeOutTrack", "IncidentLightTrack", "LegacyBloomTrack",
                "LightOverlayTrack", "LutTrack", "MeshFlareParaTrack", "SaturationBlurTrack", "SaturationTrack", "ScreenDistortionTrack",
                "SekaiDofTrack", "SolarizationTrack", "VignetteTrack"}
# mv.json
# (ModelPrefabType: CreateCharacterModelPartsGroup loads "<type>_body" from the same body bundle: the same mesh and pose,
# other spring-bone settings; only the PJSK Original dancers' would change, docs/pjsk-mv.md "Sitting and guitar bodies")
PREFAB_HANDLED, PREFAB_GAPS = {0}, {1: "sit_body: other skirt springs on a PJSK Original dancer, not exported",
                                    2: "guitar_body: other skirt colliders on a PJSK Original dancer, not exported"}
EXTRAPOLATION_HANDLED = {1}  # schedule.ts's clipTimeOf holds (Unity's Hold); the packaged dancer clips all hold (2026-12-22)
# (the sub camera's None: MvStage.renderSubFeed puts the rig back at its prefab pose outside the clip)
CAMERA_EXTRAPOLATION_HANDLED = {0, 1}


def load(p: Path):
    b = p.read_bytes()
    return json.loads(gzip.decompress(b) if b[:2] == b"\x1f\x8b" else b)


class Tally:
    def __init__(self):
        self.rows: dict[tuple[str, str], dict] = {}

    def add(self, field: str, value, mv: str, status: str, note: str = ""):
        r = self.rows.setdefault((field, str(value)), {"status": status, "note": note, "mvs": set(), "n": 0})
        r["mvs"].add(mv)
        r["n"] += 1


def classify(field: str, value, mv: str, t: Tally, handled, gaps: dict | None = None, gap_re: re.Pattern | None = None, gap_note=""):
    if (handled(value) if callable(handled) else value in handled):
        t.add(field, value, mv, "handled")
    elif gaps is not None and value in gaps:
        t.add(field, value, mv, "gap", gaps[value])
    elif gap_re is not None and gap_re.search(str(value)):
        t.add(field, value, mv, "gap", gap_note)
    else:
        t.add(field, value, mv, "NEW")


def check_mv(d: Path, t: Tally, notes: collections.Counter, note_mvs: dict):
    mv = d.name

    def note(kind: str, text: str):
        key = f"{kind}: " + re.sub(r"\d+(\.\d+)?", "#", text)
        notes[key] += 1
        note_mvs.setdefault(key, set()).add(mv)

    for kind, rel in (("stage", "stage/stage.json"), ("effects", "effects/effects.json"), ("items", "items/stage.json")):
        p = d / rel
        if not p.exists():
            continue
        data = load(p)
        for m in data.get("materials", {}).values():
            classify(f"{kind} shader", m.get("shader", ""), mv, t, lambda s: bool(SHADERS_HANDLED.match(s)), SHADER_GAPS)
            for k in m.get("keywords", []):
                classify("keyword", k, mv, t, KEYWORDS_HANDLED, KEYWORD_GAPS)
            for tex in (m.get("textures") or {}).values():
                for axis in ("m_WrapU", "m_WrapV"):
                    if isinstance(tex, dict) and axis in (tex.get("sampler") or {}):
                        classify("texture wrap", tex["sampler"][axis], mv, t, WRAP_HANDLED)
        if kind == "effects":
            # particle curves' wrap modes past their keys (MvEffects' isWrap: 0 PingPong, 1 Repeat; absent is Clamp, and
            # the exporter writes any other value, so one Unity serializes that the player doesn't wrap shows as NEW)
            def wraps(x):
                if isinstance(x, dict):
                    for k in ("m_PreInfinity", "m_PostInfinity"):
                        if k in x:
                            yield x[k]
                    for v in x.values():
                        yield from wraps(v)
                elif isinstance(x, list):
                    for v in x:
                        yield from wraps(v)
            for w in set(wraps(data.get("prefabs", {}))):
                classify("particle curve wrap", w, mv, t, {0, 1})
        if kind != "effects":
            for tr in data.get("lightTracks", []):
                classify("light track", re.sub(r"\d+", "#", f"{tr['target']}.{tr['property']}"), mv, t,
                         lambda v: bool(LIGHT_HANDLED.match(v)), gap_re=LIGHT_GAPS, gap_note="light field the player doesn't apply")
            for tr in data.get("tracks", []):
                prop = re.sub(r"\.[xyzwrgba]$", "", str(tr.get("property")))
                classify(f"{kind} track", prop, mv, t, STAGE_HANDLED, STAGE_GAPS,
                         gap_re=re.compile(r"^material\."), gap_note=STAGE_MATERIAL_GAP)
        if kind == "stage":
            si = data.get("stageInfo") or {}
            planar = data.get("planarReflection")
            classify("planar reflection (flag, components)", (int(bool(si.get("enablePlanarReflection"))),
                     "no key" if planar is None else sum(p.get("enabled") is not False for p in planar)), mv, t, PLANAR_HANDLED)
            # (PlanarReflectionPass.EnableObjectTransparentSorting: what it changes in Execute isn't ported)
            classify("planar reflection sorting", int(bool(si.get("enablePlanarReflectionSorting"))), mv, t, {0})
            # CopyTransform (MvEnvironment) is followed by name (the rigs' cameras or a stage node; an empty name never
            # initializes, Setup 0x56951D0), so a serialized `target`, which Setup would take first, isn't (docs/pjsk-mv.md,
            # "CopyTransform and StageObjDrawCameraSelect")
            for c in data.get("components") or []:
                classify("CopyTransform serialized target", bool((c.get("parameters") or {}).get("target")), mv, t, {False})
            for cv in data.get("cameraVisibility") or []:
                for s in cv.get("schedules", []):
                    classify("camera select kind", s.get("nativeLayerKind"), mv, t, {0, 1, 2})
            # (a StageObjDrawCameraSelectTrack the exporter couldn't bind is left out: its nodes would draw on both cameras)
            for n in (data.get("report") or {}).get("notes", []):
                if "no controller to bind" in str(n):
                    t.add("camera select track unbound", re.sub(r"\d+", "#", str(n)), mv, "NEW")
        for n in (data.get("report") or {}).get("notes", []):
            note(kind, str(n))
    p = d / "penlight" / "penlight.json"
    if p.exists():
        data = load(p)
        classify("penlight shader", data["material"].get("shader", ""), mv, t, PENLIGHT_SHADERS)
        classify("penlight pattern texture", data["parameter"].get("_usePatternTexture", 0), mv, t, {0},
                 {1: "the _USE_PATTERN_TEXTURE variant: drawn with the base program"})
        for tr in data.get("tracks", []):
            classify("penlight track", re.sub(r"\.[xyzwrgba]$", "", str(tr.get("property"))), mv, t, PENLIGHT_HANDLED, PENLIGHT_GAPS,
                     gap_re=re.compile(r"^_(use)?[pP]attern"), gap_note="the pattern texture's fields (its variant isn't played)")
        for n in (data.get("report") or {}).get("notes", []):
            note("penlight", str(n))
    p = d / "stage" / "post.json"
    if p.exists():
        data = load(p)
        orders = set()
        for tr in data.get("tracks", []):
            classify("post track", tr["class"], mv, t, POST_HANDLED)
            if tr["class"] == "IncidentLightTrack":
                orders.add(tr.get("paramType", 0))
        # the player draws one incident light (MvPost): an MV driving two of the game's three at once isn't handled
        classify("incident lights at once", len(orders), mv, t, {0, 1})
        for n in (data.get("report") or {}).get("notes", []):
            note("post", str(n))
    p = d / "mv.json"
    if p.exists():
        data = load(p)
        for pos in data.get("positions", []):
            classify("position prefabType", pos.get("prefabType"), mv, t, PREFAB_HANDLED, PREFAB_GAPS)
        for tr in data.get("tracks", []) + data.get("insertTracks", []):
            for c in tr["clips"]:
                classify("dancer clip pre/post", (c["pre"], c["post"]), mv, t,
                         lambda v: v[0] in EXTRAPOLATION_HANDLED and v[1] in EXTRAPOLATION_HANDLED)
        for c in data.get("camera", {}).get("track", []):
            classify("main camera clip pre/post", (c["pre"], c["post"]), mv, t,
                     lambda v: v[0] in EXTRAPOLATION_HANDLED and v[1] in EXTRAPOLATION_HANDLED)
        for c in data.get("camera", {}).get("subTrack", []):
            classify("sub camera clip pre/post", (c["pre"], c["post"]), mv, t,
                     lambda v: v[0] in CAMERA_EXTRAPOLATION_HANDLED and v[1] in CAMERA_EXTRAPOLATION_HANDLED)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("store", nargs="?", type=Path, default=STORE if STORE.exists() else MAIN_STORE)
    ap.add_argument("--mv", nargs="*", help="only these MVs")
    ap.add_argument("--all-notes", action="store_true", help="every report note kind, not the 25 commonest")
    ap.add_argument("--handled", action="store_true", help="list the handled values too")
    a = ap.parse_args()
    dirs = sorted(p for p in a.store.iterdir() if p.is_dir() and (p / "mv.json").exists() and (not a.mv or p.name in a.mv))
    t, notes, note_mvs = Tally(), collections.Counter(), {}
    for d in dirs:
        check_mv(d, t, notes, note_mvs)
    print(f"{len(dirs)} MVs in {a.store}\n")

    def section(status: str) -> int:
        rows = [(k, r) for k, r in t.rows.items() if r["status"] == status]
        if not rows:
            return 0
        print(f"== {status} ({len(rows)} values)")
        for (field, value), r in sorted(rows, key=lambda kr: (kr[0][0], -len(kr[1]["mvs"]))):
            mvs = sorted(r["mvs"])
            if status == "handled":
                print(f"  {field}: {value}  ({len(mvs)} MVs)")
            else:
                print(f"  {field}: {value}  — {len(mvs)} MVs ({', '.join(mvs[:6])}{', …' if len(mvs) > 6 else ''})"
                      + (f"  [{r['note']}]" if r["note"] else ""))
        print()
        return len(rows)

    if a.handled:
        section("handled")
    section("gap")
    print("== the exporters' report notes (left out), by kind")
    for key, n in notes.most_common(None if a.all_notes else 25):
        print(f"  {len(note_mvs[key]):4d} MVs  {n:5d} ×  {key}")
    print()
    # (last, so a log that keeps the tail keeps it)
    if section("NEW"):
        print("values the player hasn't been checked against (NEW): handle them, or list them as gaps with a note.")
        sys.exit(1)
    print("no NEW values")


if __name__ == "__main__":
    main()
