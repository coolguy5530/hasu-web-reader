#!/usr/bin/env python3
"""Package pjsk_mv_export.py's intermediate store for the site (docs/pjsk-mv.md, "The site's format"): the bucket's
layout under pjsk/mv/<id>/, written to the main checkout's public/assets/ (the shared local store).

  mv.json             format "pjsk-mv/1": the MV's positions, its dancers' tracks (motion and face clips per Character
                      track, with start, clipIn, timeScale, duration and extrapolation; the insert copies' Character<n>_insert
                      tracks apart in `insertTracks`), the CharacterOverrideTracks (`overrides`), each clip's frames and
                      fps, the camera's schedule and clips, the vocals, cut-ins, the spans each track's dancer is hidden
                      (`meshOff`, the CharacterMeshOffTracks; --mesh-off-only rewrites just that, --characters-only the
                      positions, tracks, overrides and meshOff: docs/pjsk-mv.md, "Insert copies"), and when the MV's
                      cut-ins play (`cutins`, from its cut-in timeline in --bundles; --cutins-only rewrites just that)
  motion/<clip>.bin   30 fps; per frame 21 float32 (bodyPosition xyz per unit of humanScale, bodyRotation xyzw, Position
                      pos xyz + rot xyzw, PositionOffset pos xyz + rot xyzw), all frames, then 95 int16 muscles × 1/8192
                      (HumanTrait order) for all frames. Unity axes.
  face/<clip>.bin     60 fps; per frame one uint8 per listed shape (the clip's shapes that ever move), weight × 2.55
  camera/<clip>.bin   60 fps; per frame 9 float32: mainCam's (or for sub_camera_ clips subCam's, or subCam/Camera's where
                      that's what moves) position xyz, rotation xyzw, vertical FOV in degrees (the parameter node's
                      z × 100 at 16:9, or the Camera's own field of view) and focus distance (the parameter node's
                      scale.x), NaN where the clip doesn't say. Unity axes. mv.json's clip entry lists the frame runs
                      the camera is off (`off`).
  vocal/<ab>.m4a      as exported

mv.json's vocals come from the game's musicVocals (the master data pjsk_fetch.py writes to --master): `characters` is
the singers that are game characters (ids for the default cast, cast.ts), `singers` every singer's English name, outside
characters too (outsideCharacters: GUMI, IA, …, whose ids overlap the game characters'), and `caption` the game's label
("VIRTUAL SINGER ver."). --vocals-only rewrites just that in the packaged mv.json files.

  uv run --with numpy python -I scripts/pjsk_mv_package.py --export <dir> --out <public/assets/pjsk/mv> (<id>... | --all)
"""
from __future__ import annotations

import argparse
import json
import re
import shutil
import zlib
from pathlib import Path

import numpy as np

FORMAT = "pjsk-mv/1"
MUSCLE_SCALE = 8192  # muscles reach −3.5..+1.8 (docs), inside ±4
MAIN_CAM = zlib.crc32(b"mainCam")
SUB_CAM = zlib.crc32(b"subCam")
SUB_CAM_CAMERA = zlib.crc32(b"subCam/Camera")
CHAR_TRACK = re.compile(r"^Character(\d+)(_insert)?(?:_(Female|Male))?$")
DEFAULT_MASTER = Path.home() / "github" / "hasu-web-reader" / "data-inspect" / "pjsk" / "master"


class Vocals:
    """mv.json's vocals from the master data (musicVocals, gameCharacters, outsideCharacters)."""

    def __init__(self, master: Path):
        load = lambda name: json.loads((master / f"{name}.json").read_text(encoding="utf-8"))
        self.rows = {v["id"]: v for v in load("musicVocals")}
        self.names = {("game_character", c["id"]): c["givenName"] for c in load("gameCharacters")}
        self.names |= {("outside_character", c["id"]): c["name"] for c in load("outsideCharacters")}

    def __call__(self, vocals: list[dict]) -> list[dict]:
        out = []
        for v in vocals:
            row = self.rows[v["id"]]
            chars = sorted(row["characters"], key=lambda c: c["seq"])
            out.append({
                "id": v["id"], "type": v["type"], "assetbundleName": v["assetbundleName"],
                "characters": [c["characterId"] for c in chars if c["characterType"] == "game_character"],
                "singers": [self.names.get((c["characterType"], c["characterId"]), f"#{c['characterId']}") for c in chars],
                "caption": row.get("caption"),
            })
        return out


def off_runs(on: list | None) -> list:
    """[first, last] frame of each run the camera is off (its Camera disabled or a GameObject inactive)."""
    if not on or all(on):
        return []
    off, start = [], None
    for f, v in enumerate(on + [1]):
        if not v and start is None:
            start = f
        elif v and start is not None:
            off.append([start, f - 1])
            start = None
    return off


def qmul(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    ax, ay, az, aw = np.moveaxis(a, -1, 0)
    bx, by, bz, bw = np.moveaxis(b, -1, 0)
    return np.stack([aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx,
                     aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz], -1)


def qrot(q: np.ndarray, v: np.ndarray) -> np.ndarray:
    u, w = q[..., :3], q[..., 3:4]
    t = 2 * np.cross(u, v)
    return v + w * t + np.cross(u, t)


def look_rotation(f: np.ndarray) -> np.ndarray:
    """Unity's Quaternion.LookRotation(forward, Vector3.up) per row (Transform.LookAt's worldUp default)."""
    z = f / np.maximum(np.linalg.norm(f, axis=-1, keepdims=True), 1e-9)
    x = np.cross([0.0, 1.0, 0.0], z)
    x /= np.maximum(np.linalg.norm(x, axis=-1, keepdims=True), 1e-9)
    y = np.cross(z, x)
    m = np.stack([x, y, z], -1)  # columns: right, up, forward
    out = np.zeros((len(f), 4))
    for i, r in enumerate(m):
        tr = r[0, 0] + r[1, 1] + r[2, 2]
        if tr > 0:
            s_ = np.sqrt(tr + 1) * 2
            out[i] = [(r[2, 1] - r[1, 2]) / s_, (r[0, 2] - r[2, 0]) / s_, (r[1, 0] - r[0, 1]) / s_, s_ / 4]
        elif r[0, 0] > r[1, 1] and r[0, 0] > r[2, 2]:
            s_ = np.sqrt(1 + r[0, 0] - r[1, 1] - r[2, 2]) * 2
            out[i] = [s_ / 4, (r[0, 1] + r[1, 0]) / s_, (r[0, 2] + r[2, 0]) / s_, (r[2, 1] - r[1, 2]) / s_]
        elif r[1, 1] > r[2, 2]:
            s_ = np.sqrt(1 + r[1, 1] - r[0, 0] - r[2, 2]) * 2
            out[i] = [(r[0, 1] + r[1, 0]) / s_, s_ / 4, (r[1, 2] + r[2, 1]) / s_, (r[0, 2] - r[2, 0]) / s_]
        else:
            s_ = np.sqrt(1 + r[2, 2] - r[0, 0] - r[1, 1]) * 2
            out[i] = [(r[0, 2] + r[2, 0]) / s_, (r[1, 2] + r[2, 1]) / s_, s_ / 4, (r[1, 0] - r[0, 1]) / s_]
    return out


SUB_ROOT, SUB_CAM_PARAM, SUB_TARGET = 0, zlib.crc32(b"subCam/CamParam"), zlib.crc32(b"subCam/target")
# the SubCamera rig prefab's rest (the app's own data, docs/pjsk-mv.md, "The game's camera rigs"): every node at the
# identity but CamParam (z 0.35); the Camera's field of view 30
SUB_REST = {SUB_CAM_PARAM: (np.array([0.0, 0.0, 0.35]), np.array([0.0, 0.0, 0.0, 1.0]), np.ones(3))}
SUB_FOV = 30.0


def sub_camera(d: dict, a: np.ndarray) -> np.ndarray:
    """The sub camera per frame, as SubCamera.LateUpdate (RVA 0x561D194) leaves its Camera: posed by the rig
    (SubCamera root · subCam · subCam/Camera, each node's sampled local transform or the prefab's rest), turned to
    LookAt(subCam/target) where activeTarget is on, FOV = CamParam.localPosition.z × 100 where useCameraParam is on,
    otherwise the Camera's own field of view; focus CamParam's scale.x then, NaN otherwise. Unity axes."""
    F = d["frames"]
    idx = {h: i for i, h in enumerate(d["paths"])}

    def local(h):
        if h in idx:
            r = a[:, idx[h]].astype(np.float64)
            return r[:, 0:3], r[:, 3:7] / np.maximum(np.linalg.norm(r[:, 3:7], axis=1, keepdims=True), 1e-9), r[:, 7:10]
        p, q, sc = SUB_REST.get(h, (np.zeros(3), np.array([0.0, 0.0, 0.0, 1.0]), np.ones(3)))
        return np.tile(p, (F, 1)), np.tile(q, (F, 1)), np.tile(sc, (F, 1))

    def world(chain):
        P, Q, S = np.zeros((F, 3)), np.tile([0.0, 0.0, 0.0, 1.0], (F, 1)), np.ones((F, 3))
        for h in chain:
            p, q, sc = local(h)
            P = P + qrot(Q, S * p)
            Q = qmul(Q, q)
            S = S * sc
        return P, Q

    pos, rot = world([SUB_ROOT, SUB_CAM, SUB_CAM_CAMERA])
    if "activeTarget" in d and any(d["activeTarget"]):
        tpos, _ = world([SUB_ROOT, SUB_CAM, SUB_TARGET])
        look = look_rotation(tpos - pos)
        # Transform.LookAt leaves the rotation alone when the target is where the camera is (a zero view vector: the
        # look rotation fails and nothing is set), as in the MVs that switch activeTarget on but never move `target`
        # off the rig's subCam (0212, 0325, 0498, 0540, 103980-103983)
        apart = np.linalg.norm(tpos - pos, axis=1) > 1e-5
        on = (np.array(d["activeTarget"], bool)[:F] & apart)[:, None]
        rot = np.where(on, look, rot)
    fov = np.array(d["fov"], np.float64)[:F] if "fov" in d else np.full(F, SUB_FOV)
    focus = np.full(F, np.nan)
    if "useCameraParam" in d and any(d["useCameraParam"]):
        pp, _, ps = local(SUB_CAM_PARAM)
        use = np.array(d["useCameraParam"], bool)[:F]
        fov = np.where(use, pp[:, 2] * 100, fov)
        focus = np.where(use, ps[:, 0], focus)
    return np.concatenate([pos, rot, fov[:, None], focus[:, None]], axis=1)


def sub_target(data: dict) -> list[int]:
    """The sub camera's render target, [width, height]: LiveMonitorManager.CreateSubCameraRenderTexture (RVA 0x562AAE8)
    takes cameraInfo.subCameraCustomWidth / Height for SubCameraResolution Custom (1), else 256 x 128."""
    ci = data.get("cameraInfo") or {}
    if ci.get("subCameraResolution") == 1 and ci.get("subCameraCustomWidth") and ci.get("subCameraCustomHeight"):
        return [int(ci["subCameraCustomWidth"]), int(ci["subCameraCustomHeight"])]
    return [256, 128]


MESH_OFF_TRACK = re.compile(r"^Character(\d+)_MeshOff(_insert)?$")


DEFAULT_BUNDLES = DEFAULT_MASTER.parent / "bundles"


def cut_ins(mv: int, bundles: Path, export: Path, master: Path) -> list[dict]:
    """mv.json `cutins`: when the MV's cut-ins play (the game's another 3D MV cut-ins: a short scene of one character, its
    own small MV, shown instead of the MV while it plays, for a player who owns the card that unlocks it). The parent's
    `live_pv/timeline/<mv>/cutin` bundle (33 MVs on 2026-12-21; none for the others) holds a CutInTrack whose CutInClips
    (Sekai.Core.Live, 7.2.0 dump.cs) give each cut-in's `cutinIndex`, the window it plays in, and its entry and exit
    transitions (a colour faded to over `in` seconds and from over `out`). Cut-in n is the MV 100000 + mv × 10 + n
    (200000 + … for Henceforth's, 2048xx), matched by the master's another3dmvCutIns (musicId, cutInNo = n + 1, cardId).
    Each entry: index, mv (the cut-in's id), start, duration (song seconds), character (the cut-in dancer's game character,
    from its position's gameCharacterUnits id), card (the unlocking card, or null), entry and exit as
    [r, g, b, a, in, out]."""
    path = bundles / f"live_pv/timeline/{mv:04d}/cutin"
    if not path.exists():
        return []
    import UnityPy  # noqa: PLC0415 (only for the MVs with cut-ins)

    UnityPy.config.FALLBACK_UNITY_VERSION = "2022.3.52f1"
    env = UnityPy.load(str(path))
    objs = {o.path_id: o for o in env.objects}

    def script(tt: dict) -> str:
        o = objs.get(tt.get("m_Script", {}).get("m_PathID"))
        return o.read_typetree().get("m_ClassName", "") if o is not None else ""

    load = lambda name: json.loads((master / f"{name}.json").read_text(encoding="utf-8"))
    units = {u["id"]: u["gameCharacterId"] for u in load("gameCharacterUnits")}
    cards = {r["cutInNo"]: r["cardId"] for r in (load("another3dmvCutIns") if (master / "another3dmvCutIns.json").exists() else [])
             if r["musicId"] == mv}
    out = []
    for o in env.objects:
        if o.type.name != "MonoBehaviour":
            continue
        tt = o.read_typetree()
        if script(tt) != "CutInTrack" or tt.get("m_Muted"):
            continue
        for c in tt.get("m_Clips", []):
            a = objs[c["m_Asset"]["m_PathID"]].read_typetree()
            n = a["cutinIndex"]
            child = next((base + mv * 10 + n for base in (100000, 200000) if (export / str(base + mv * 10 + n) / "mv.json").exists()), None)
            if child is None:
                raise ValueError(f"{mv}: cut-in {n} has no exported MV ({100000 + mv * 10 + n} or {200000 + mv * 10 + n})")
            cm = json.loads((export / str(child) / "mv.json").read_text())
            ci = cm["musicVideoData"]["characterInfos"]
            col = lambda k: [round(a[f"{k}TransitionColor"][x], 4) for x in "rgba"] + [round(a[f"{k}TransitionInDuration"], 4), round(a[f"{k}TransitionOutDuration"], 4)]
            out.append({"index": n, "mv": child, "start": round(c["m_Start"], 4), "duration": round(c["m_Duration"], 4),
                        "character": units.get(ci[0]["id"]) if ci else None, "card": cards.get(n + 1),
                        "entry": col("entry"), "exit": col("exit")})
    return sorted(out, key=lambda x: x["start"])


def mesh_off(m: dict) -> dict[str, list[list[float]]]:
    """mv.json `meshOff`: per track key (`n` for Character<n>, `n_insert` for Character<n>_insert), the [start, end]
    spans the dancer that track drives isn't drawn. The game binds a CharacterMeshOffTrack by its name (`Character{n}` +
    "_MeshOff", `_MeshOff_insert` for an insert copy's: string literals of the 7.2.0 client) and hides the character
    while a clip plays (CharacterMeshOffMixerBehaviour.EnableProcess); every clip in the MVs (1,414 in 75 MVs,
    2026-12-21) has state AllHide, the whole body."""
    out: dict[str, list[list[float]]] = {}
    for t in m["tracks"]["character"]:
        g = MESH_OFF_TRACK.match(t["name"])
        if not g or t["type"] != "CharacterMeshOffTrack" or t["muted"]:
            continue
        spans = out.setdefault(g.group(1) + (g.group(2) or ""), [])
        spans += [[round(c["start"], 4), round(c["start"] + c["duration"], 4)] for c in t["clips"] if c["duration"] > 0]
        spans.sort()
    return out


REFLECTION_OFF_TRACK = re.compile(r"^Character(\d+)_ReflectionOff(_insert)?$")


def reflection_off(m: dict) -> dict[str, list[list[float]]]:
    """mv.json `reflectionOff`: per track key (as meshOff's), the [start, end] spans the dancer's floor reflection isn't
    drawn (a CharacterReflectionOffTrack, bound by its name, Character{n}_ReflectionOff(_insert): CharacterModel
    .SetReflectionOff sets _CharacterReflectionOff, which zeroes her mirrored pass's positions), and under `all` the
    spans no reflection is drawn (CharacterReflectionOffAllTrack, ReflectionOff_All: SetIsHidingAll, the mirrored
    passes not queued). 128 + 93 tracks in the MVs (2026-12-22)."""
    out: dict[str, list[list[float]]] = {}
    for t in m["tracks"]["character"]:
        if t["muted"]:
            continue
        if t["type"] == "CharacterReflectionOffAllTrack":
            key = "all"
        elif t["type"] == "CharacterReflectionOffTrack" and (g := REFLECTION_OFF_TRACK.match(t["name"])):
            key = g.group(1) + (g.group(2) or "")
        else:
            continue
        spans = out.setdefault(key, [])
        spans += [[round(c["start"], 4), round(c["start"] + c["duration"], 4)] for c in t["clips"] if c["duration"] > 0]
        spans.sort()
    return out


def dancer_tracks(m: dict, insert: bool) -> list[dict]:
    """mv.json `tracks` (Character<n>) or `insertTracks` (Character<n>_insert, the insert copies'): each track's dances or
    faces. The copies' are apart so a player that doesn't know them (before 2026-12-22) can't take them for a position's."""
    tracks = []
    for t in m["tracks"]["character"]:
        g = CHAR_TRACK.match(t["name"])
        # (the export's lists: its faces are the blend shape clips, CRASH THE PARTY's facial_* too)
        motion, face = set(m["clips"]["motion"]), set(m["clips"]["face"])
        clips = [c for c in t["clips"] if c["clip"] in motion or c["clip"] in face]
        if not g or not clips or t["muted"] or bool(g.group(2)) != insert:
            continue
        kinds = {"motion" if c["clip"] in motion else "face" for c in clips}
        tracks.append({
            "position": int(g.group(1)), "variant": (g.group(3) or "").lower() or None,
            "kind": "motion" if kinds == {"motion"} else "face" if kinds == {"face"} else "mixed",
            # (loop: AnimationPlayableAsset.m_Loop On, the clip wraps within its asset; no packaged AnimationClip sets
            # m_LoopTime, so Off and the clip's own setting both hold: 2026-12-22)
            "clips": [{k: c[k] for k in ("clip", "start", "clipIn", "timeScale", "duration", "pre", "post")}
                      | ({"loop": True} if c.get("loop") == 1 else {}) for c in clips],
        })
    return tracks


def overrides(m: dict, bundles: Path | None) -> list[dict]:
    """mv.json `overrides`: the CharacterOverrideTracks the game plays (docs/pjsk-mv.md, "Insert copies").

    CharacterOverrideMixerBehaviour.ProcessFrame (RVA 0x569DE44, 7.2.0) hides the model in its track's formation slot
    every frame; while a clip plays (GetClip: the first in the track's clip list whose span holds the time) it binds the
    track's Character<_characterIndex> (or Character<n>_insert) tracks to model `characterIndex`
    (MusicVideoData.characterInfos), sets that model's world position to `characterPosition` (UpdatePosition) and shows
    it unless `hideCharacter`; with none it binds the formation's own model back (Initialize: GetCharacter(_formationId)).
    Unity builds no mixer for a muted track or one without clips, so those are left out. Positions in glTF axes (x
    negated). Exports before the fields were recorded (pjsk_mv_export.py's timeline) read them from the bundle."""
    tracks = m["tracks"]["character"]
    if any(t["type"] == "CharacterOverrideTrack" and "fields" not in t for t in tracks):
        if bundles is None:
            raise ValueError("the export has no override fields: pass --bundles")
        import sys  # UnityPy (uv's pjsk group), only for old exports
        sys.path.insert(0, str(Path(__file__).parent))
        import pjsk_mv_export
        tracks, _ = pjsk_mv_export.timeline(bundles / f"live_pv/timeline/{m['id']:04d}/character")
    out = []
    for t in tracks:
        if t["type"] != "CharacterOverrideTrack" or t.get("mutedInHierarchy", t["muted"]) or not t["clips"]:
            continue
        f = t["fields"]
        out.append({
            "track": f["_characterIndex"], "insert": bool(f["_isInsertCharacter"]), "formation": f["_formationId"],
            "clips": [{"start": round(c["start"], 4), "end": round(c["start"] + c["duration"], 4),
                       "model": c["fields"]["characterIndex"],
                       "position": [round(-c["fields"]["characterPosition"]["x"], 4), round(c["fields"]["characterPosition"]["y"], 4),
                                    round(c["fields"]["characterPosition"]["z"], 4)],
                       "hide": bool(c["fields"].get("hideCharacter"))}
                      # (a clip whose asset isn't in the bundle has no playable: Unity skips it)
                      for c in t["clips"] if c.get("fields")],
        })
    return out


def positions(data: dict) -> list[dict]:
    """mv.json `positions`: MusicVideoData.characterInfos, with `insert` (isInsertCharacter: a copy for some shots) and
    `loadInactive` (isLoadInActive: not drawn until a CharacterOverrideTrack shows it; CharacterNode.SetupAndBindCharacter
    calls UpdateMeshView(!isLoadInActive))."""
    return [{k: ci.get(k) for k in ("id", "prefabType", "isHeelOffset", "defaultHeelOffset")}
            | {"motionType": ci["motionInfo"]["motionType"], "uniqueCharacterIds": ci["motionInfo"]["uniqueCharacterIds"],
               "insert": bool(ci.get("isInsertCharacter")), "loadInactive": bool(ci.get("isLoadInActive"))}
            for ci in data["characterInfos"]]


def characters(m: dict, bundles: Path | None) -> dict:
    """mv.json's dancer parts, from the export (--characters-only rewrites just these)."""
    return {"positions": positions(m["musicVideoData"]), "tracks": dancer_tracks(m, False),
            "insertTracks": dancer_tracks(m, True), "meshOff": mesh_off(m), "reflectionOff": reflection_off(m), "overrides": overrides(m, bundles)}


def package(src: Path, dest: Path, vocals: Vocals, bundles: Path = DEFAULT_BUNDLES, master: Path = DEFAULT_MASTER) -> dict:
    m = json.loads((src / "mv.json").read_text())
    if not m.get("complete"):
        raise ValueError("export not complete")
    for sub in ("motion", "face", "camera", "vocal"):
        (dest / sub).mkdir(parents=True, exist_ok=True)

    motions = {}
    for name in m["clips"]["motion"]:
        meta = json.loads((src / "motion" / f"{name}.json").read_text())
        a = np.fromfile(src / "motion" / f"{name}.bin", dtype="<f4").reshape(meta["frames"], meta["stride"])
        q = np.clip(np.round(a[:, :95] * MUSCLE_SCALE), -32767, 32767).astype("<i2")
        with open(dest / "motion" / f"{name}.bin", "wb") as f:
            f.write(np.ascontiguousarray(a[:, 95:116], dtype="<f4").tobytes())
            f.write(q.tobytes())
        motions[name] = {"frames": meta["frames"], "fps": meta["fps"], "still": m["motions"][name]["still"]}

    faces = {}
    for name in m["clips"]["face"]:
        d = json.loads((src / "face" / f"{name}.json").read_text())
        a = np.array(d["data"], dtype=np.float32).reshape(d["frames"], -1)
        keep = [i for i in range(a.shape[1]) if np.abs(a[:, i]).max() > 0.01]
        np.clip(np.round(a[:, keep] * 2.55), 0, 255).astype(np.uint8).tofile(dest / "face" / f"{name}.bin")
        faces[name] = {"frames": d["frames"], "fps": d["fps"], "shapes": [d["shapes"][i] for i in keep]}

    cameras = {}
    clips = [(n, MAIN_CAM) for n in m["clips"]["camera"]] + [(n, SUB_CAM) for n in m["clips"].get("subCamera", [])]
    for name, anchor in clips:
        d = json.loads((src / "camera" / f"{name}.json").read_text())
        a = np.array(d["data"], dtype=np.float32).reshape(d["frames"], len(d["paths"]), 10)
        if anchor == SUB_CAM:
            out = sub_camera(d, a)
            out.astype("<f4").tofile(dest / "camera" / f"{name}.bin")
            cameras[name] = {"frames": d["frames"], "fps": d["fps"]}
            off = off_runs(d.get("on"))
            if off:
                cameras[name]["off"] = off
            continue
        cam = d["paths"].index(anchor)
        # the parameter node: the other one (PostEffectV2.parameterTransform for the main camera, SubCamera.cameraParameter
        # for the sub camera), position.z × 100 = FOV, scale.x = focus
        others = [i for i in range(len(d["paths"])) if i != cam]
        if len(others) > 1:
            raise ValueError(f"{name}: expected the camera and one parameter node, got {d['paths']}")
        if others:
            prm = others[0]
            out = np.concatenate([a[:, cam, 0:7], a[:, prm, 2:3] * 100, a[:, prm, 7:8]], axis=1)
        elif "fov" in d:
            # the Camera's field of view (vertical, Unity's Camera.fieldOfView); no focus distance
            fov = np.array(d["fov"], np.float32)[:, None]
            out = np.concatenate([a[:, cam, 0:7], fov, np.full((len(a), 1), np.nan, np.float32)], axis=1)
        else:
            # a fixed camera (MVs 0212, 0325: mainCam's constant pose only): the parameter node keeps the rig prefab's
            # values, which aren't in the CDN bundles; NaN, and the player falls back (mvCamera.ts)
            out = np.concatenate([a[:, cam, 0:7], np.full((len(a), 2), np.nan, np.float32)], axis=1)
        out.astype("<f4").tofile(dest / "camera" / f"{name}.bin")
        cameras[name] = {"frames": d["frames"], "fps": d["fps"]}
        off = off_runs(d.get("on"))
        if off:
            cameras[name]["off"] = off

    for v in m["vocals"]:
        shutil.copyfile(src / "vocal" / f"{v['assetbundleName']}.m4a", dest / "vocal" / f"{v['assetbundleName']}.m4a")

    dancers = characters(m, bundles)
    tracks = dancers["tracks"]

    def track_of(rig: str, names: set[str]) -> list[dict]:
        return [{k: c[k] for k in ("clip", "start", "clipIn", "timeScale", "duration", "pre", "post")}
                for t in m["tracks"]["camera"] if t["name"] == rig and not t["muted"]
                for c in t["clips"] if c["clip"] in cameras and c["clip"] in names]
    cam_track = track_of("MainCamera", set(m["clips"]["camera"]))
    # (the export's: the SubCamera track's Transform clip, whatever its name)
    sub_track = track_of("SubCamera", set(m["clips"].get("subCamera", [])))
    data = m["musicVideoData"]
    ends = [c["start"] + c["duration"] for t in tracks for c in t["clips"]] + [c["start"] + c["duration"] for c in cam_track]
    cut = data.get("cutinInfo") or {}
    out = {
        "format": FORMAT,
        "id": m["id"],
        "name": m["name"],
        "title": m["title"],
        "fillerSec": m["fillerSec"],
        "duration": max(ends) if ends else 0,
        "positions": dancers["positions"],
        "tracks": tracks,
        "insertTracks": dancers["insertTracks"],
        "meshOff": dancers["meshOff"],
        "reflectionOff": dancers["reflectionOff"],
        "overrides": dancers["overrides"],
        "cutins": cut_ins(m["id"], bundles, src.parent, master),
        "camera": {"track": cam_track, "subTrack": sub_track, "clips": cameras, "subTarget": sub_target(data)},
        "motions": motions,
        "faces": faces,
        "vocals": vocals(m["vocals"]),
        "cutin": {"parent": cut.get("ParentId") or None, "children": cut.get("ChildIds") or []},
        "sources": m["sources"],
    }
    (dest / "mv.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("ids", nargs="*")
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--export", type=Path, help="pjsk_mv_export.py's store (not needed with --vocals-only)")
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--master", type=Path, default=DEFAULT_MASTER)
    ap.add_argument("--vocals-only", action="store_true", help="rewrite only the vocals of the packaged mv.json files")
    ap.add_argument("--mesh-off-only", action="store_true", help="rewrite only meshOff of the packaged mv.json files (from --export)")
    ap.add_argument("--cutins-only", action="store_true", help="rewrite only cutins of the packaged mv.json files (from --bundles and --export)")
    ap.add_argument("--characters-only", action="store_true",
                    help="rewrite only the dancer parts (positions, tracks, meshOff, overrides) of the packaged mv.json files (from --export)")
    ap.add_argument("--bundles", type=Path, default=DEFAULT_BUNDLES,
                    help="pjsk_fetch.py's bundles (the cut-in timelines; the override fields of exports made before they were recorded)")
    a = ap.parse_args()
    if not a.vocals_only and not a.export:
        ap.error("--export is needed unless --vocals-only")
    ids = sorted(p.parent.name for p in (a.out if a.vocals_only or a.mesh_off_only or a.cutins_only or a.characters_only else a.export).glob("*/mv.json")) if a.all else a.ids
    vocals = Vocals(a.master)
    failed = []
    for n, mv in enumerate(ids, 1):
        try:
            if a.cutins_only:
                f = a.out / mv / "mv.json"
                out = json.loads(f.read_text(encoding="utf-8"))
                out["cutins"] = cut_ins(out["id"], a.bundles, a.export, a.master)
                f.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
                if out["cutins"]:
                    print(f"[{mv}] {n}/{len(ids)} cutins: {len(out['cutins'])}", flush=True)
                continue
            if a.mesh_off_only:
                f = a.out / mv / "mv.json"
                out = json.loads(f.read_text(encoding="utf-8"))
                exp = json.loads((a.export / mv / "mv.json").read_text())
                out["meshOff"] = mesh_off(exp)
                out["reflectionOff"] = reflection_off(exp)
                f.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
                print(f"[{mv}] {n}/{len(ids)} meshOff: {sum(map(len, out['meshOff'].values()))} spans", flush=True)
                continue
            if a.characters_only:
                f = a.out / mv / "mv.json"
                out = json.loads(f.read_text(encoding="utf-8"))
                m = json.loads((a.export / mv / "mv.json").read_text())
                parts = characters(m, a.bundles)
                missing = [c["clip"] for t in parts["tracks"] + parts["insertTracks"] for c in t["clips"]
                           if c["clip"] not in (out["motions"] if c["clip"].startswith("motion_") else out["faces"])]
                if missing:
                    raise ValueError(f"clips not packaged: {missing[:5]}")
                out.update(parts)
                ends = [c["start"] + c["duration"] for t in out["tracks"] for c in t["clips"]] + \
                       [c["start"] + c["duration"] for c in out["camera"]["track"]]
                out["duration"] = max(ends) if ends else 0
                f.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
                print(f"[{mv}] {n}/{len(ids)} dancers: {len(parts['insertTracks'])} insert tracks, {len(parts['overrides'])} overrides", flush=True)
                continue
            if a.vocals_only:
                f = a.out / mv / "mv.json"
                out = json.loads(f.read_text(encoding="utf-8"))
                out["vocals"] = vocals(out["vocals"])
                f.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
                print(f"[{mv}] {n}/{len(ids)} vocals", flush=True)
                continue
            package(a.export / mv, a.out / mv, vocals, a.bundles, a.master)
            print(f"[{mv}] {n}/{len(ids)} packaged", flush=True)
        except Exception as e:
            print(f"[{mv}] {n}/{len(ids)} failed: {e}", flush=True)
            failed.append(mv)
    if failed:
        raise SystemExit("failed: " + " ".join(failed))


if __name__ == "__main__":
    main()
