#!/usr/bin/env python3
"""Export Project Sekai 3D MVs from the game's bundles (docs/pjsk-mv.md), phase 2: per MV its settings and Timeline
schedule, every dance baked to humanoid poses in Unity (MvBake.cs), the camera and the faces sampled in Unity
(MvSample.cs), and every vocal version decoded. Writes an intermediate store; packaging for the site comes with the
player (phase 3).

Reads bundles fetched by pjsk_fetch.py (`get --no-deps`): live_pv/mv_data/<id>, live_pv/timeline/<id>/{character,camera},
music/long/<vocal>, and the body and face bundles below. Writes <out>/<id>/:
  mv.json                  settings, schedule, clip lists, camera paths, vocals, source bundle hashes, outputs
  motion/<clip>.bin|.json  MvBake: frames x 116 float32 (muscles, body pose, formation), 30 fps
  camera/<clip>.json       MvSample: the camera rigs' nodes (mainCam or subCam, the parameter node), 60 fps; and, from
                           the clip itself, the Camera's field of view and whether the camera is on (camera_fields)
  face/<clip>.json         MvSample: blendshape weights on the game's face, 60 fps
  vocal/<ab>.m4a           AAC, from the .acb through vgmstream (built-in key) and ffmpeg
An MV whose mv.json lists the same source hashes and export version is skipped (--force redoes it), which is what the
recurring ingest relies on.

  uv run --group pjsk python -I scripts/pjsk_mv_export.py --bundles <data-inspect/pjsk/bundles> --out <dir> \\
      --unity <Unity 2022.3.62f2 binary> --project <copy of tools/unity-retarget> [--batch 20] [--force] (<id>... | --all)
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import zlib
from pathlib import Path

import numpy as np
import UnityPy

UnityPy.config.FALLBACK_UNITY_VERSION = "2022.3.52f1"  # PJSK strips the version from bundle headers

sys.path.insert(0, str(Path(__file__).parent))
from pjsk_forge_names import forge  # noqa: E402
import unity_assets as UA  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
EXPORT_VERSION = 3  # 2: per-clip status (dance or layer) in mv.json; 3: sub camera clips, their Camera fields
# one T-pose body for every bake: the clips set every bone's position and all figures share one skeleton (docs)
BODY = "live_pv/model/characterv2/body/01/0001/ladies_m"
FACE = "live_pv/model/characterv2/face/01/0001"
VGMSTREAM_DRIVER = ROOT / "scripts" / "vgmstream_wasm.cjs"


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read_bundle(path: Path):
    env = UnityPy.load(str(path))
    return env, {o.path_id: o for o in env.objects}


def script_name(objs, tt) -> str:
    try:
        return objs[tt["m_Script"]["m_PathID"]].read_typetree()["m_ClassName"]
    except Exception:
        return ""


def mv_data(path: Path) -> dict:
    env, objs = read_bundle(path)
    for o in env.objects:
        if o.type.name == "MonoBehaviour":
            tt = o.read_typetree()
            if script_name(objs, tt) == "MusicVideoData":
                return {k: v for k, v in tt.items() if not k.startswith("m_")}
    raise ValueError(f"no MusicVideoData in {path}")


def timeline(path: Path) -> tuple[list[dict], dict[str, list]]:
    """The timeline's tracks (groups flattened) with their clips, and every AnimationClip's generic bindings."""
    env, objs = read_bundle(path)
    bindings = {}
    for o in env.objects:
        if o.type.name == "AnimationClip":
            tt = o.read_typetree()
            bindings[tt["m_Name"]] = tt["m_ClipBindingConstant"]["genericBindings"]
    tracks = []

    def walk(pid: int, group: str | None, group_muted: bool):
        tr = objs[pid].read_typetree()
        kind = script_name(objs, tr)
        # a CharacterOverrideTrack's own fields (_characterIndex, _isInsertCharacter, _formationId) and its clips' (the
        # model, its world position, hideCharacter): docs/pjsk-mv.md, "Insert copies"
        own = kind == "CharacterOverrideTrack"
        clips = []
        for c in tr.get("m_Clips", []):
            name = None
            fields = None
            loop = 0
            asset = objs.get(c["m_Asset"]["m_PathID"])
            if asset is not None:
                at = asset.read_typetree()
                loop = at.get("m_Loop", 0)  # AnimationPlayableAsset.LoopMode: 0 the clip's own setting, 1 on, 2 off
                clip = at.get("m_Clip")
                if clip and clip["m_PathID"] in objs:
                    name = objs[clip["m_PathID"]].read_typetree()["m_Name"]
                if own:
                    fields = {k: v for k, v in at.items() if not k.startswith("m_") and k != "<Track>k__BackingField"}
            clips.append({"clip": name, "start": c["m_Start"], "clipIn": c["m_ClipIn"], "timeScale": c["m_TimeScale"],
                          "duration": c["m_Duration"], "pre": c["m_PreExtrapolationMode"],
                          "post": c["m_PostExtrapolationMode"], "displayName": c.get("m_DisplayName")}
                         | ({"fields": fields} if fields is not None else {}) | ({"loop": loop} if loop else {}))
        muted = bool(tr.get("m_Muted"))
        tracks.append({"name": tr["m_Name"], "type": kind, "group": group, "muted": muted,
                       "mutedInHierarchy": muted or group_muted, "clips": clips}
                      | ({"fields": {k: v for k, v in tr.items() if k.startswith("_")}} if own else {}))
        for child in tr.get("m_Children", []):
            walk(child["m_PathID"], tr["m_Name"], muted or group_muted)

    for o in env.objects:
        if o.type.name == "MonoBehaviour":
            tt = o.read_typetree()
            if script_name(objs, tt) == "TimelineAsset":
                for t in tt["m_Tracks"]:
                    walk(t["m_PathID"], None, False)
    return tracks, bindings


# a face clip's bindings: blend shapes (GenericBinding customType 20) of the SkinnedMeshRenderer (typeID 137) at "Face"
FACE_BINDING = (137, 20, zlib.crc32(b"Face"))


def prepare(mv: str, bundles: Path, out: Path, vocals: list[dict], musics: dict, force: bool) -> dict | None:
    """Stage A for one MV: mv.json, and the Unity and audio work it needs (None when it's up to date)."""
    src = {
        "mv_data": bundles / f"live_pv/mv_data/{mv}",
        "character": bundles / f"live_pv/timeline/{mv}/character",
        "camera": bundles / f"live_pv/timeline/{mv}/camera",
    }
    for v in vocals:
        src[f"vocal:{v['assetbundleName']}"] = bundles / f"music/long/{v['assetbundleName']}"
    missing = [str(p) for p in src.values() if not p.exists()]
    if missing:
        print(f"[{mv}] missing bundles: {missing}")
        return None
    hashes = {k: sha256(p) for k, p in src.items()}
    dest = out / mv
    meta_path = dest / "mv.json"
    if meta_path.exists() and not force:
        old = json.loads(meta_path.read_text())
        if old.get("exportVersion") == EXPORT_VERSION and old.get("sources") == hashes and old.get("complete"):
            return None
    dest.mkdir(parents=True, exist_ok=True)
    data = mv_data(src["mv_data"])
    char_tracks, char_bind = timeline(src["character"])
    cam_tracks, cam_bind = timeline(src["camera"])
    motions = sorted(n for n in char_bind if n.startswith("motion_"))
    # the faces: the clips that animate the Face mesh's blend shapes, whatever they're called (CRASH THE PARTY's are
    # facial_*; not ロストアンブレラ's umbrella clips, whose blend shapes are the props')
    faces = sorted(n for n in char_bind if any((b["typeID"], b.get("customType"), b["path"]) == FACE_BINDING for b in char_bind[n]))
    cameras = sorted(n for n in cam_bind if n.startswith("main_camera_"))
    # the sub camera: what the stage's monitors show, and the whole picture in the MVs whose main camera is parked on a
    # screen (0212, 0325: main_camera is one constant frame). The game binds the camera timeline's tracks by name to the
    # rig's objects (CameraNodeBase.BindTimeline: PlayableBinding.streamName into TimelineBindingObject, which
    # SetupSubCameraObject fills with the sub camera's own name), so it's the Transform clip on the SubCamera track,
    # whatever the clip is called (sub_Camera_*, Sub_camera_*); ハッピーシンセサイザ's sub_Camera_0010 sits on a track
    # named "Animation Track", which the game never binds
    on_sub = {c["clip"] for t in cam_tracks if t["name"] == "SubCamera" and not t["muted"] for c in t["clips"] if c["clip"]}
    subs = sorted(n for n in on_sub if any(b["typeID"] == 4 for b in cam_bind.get(n, [])))
    sub_paths = sorted({b["path"] for n in subs for b in cam_bind[n] if b["typeID"] == 4})
    # the camera rig's nodes, only known by their path hashes (the rig is a prefab in the APK)
    cam_paths = sorted({b["path"] for n in cameras for b in cam_bind[n] if b["typeID"] == 4})
    music = musics.get(int(mv), {})
    meta = {
        "exportVersion": EXPORT_VERSION,
        "complete": False,
        "id": int(mv),
        "name": data.get("name"),
        "title": music.get("title"),
        "fillerSec": music.get("fillerSec"),
        "musicVideoData": data,
        "tracks": {"character": char_tracks, "camera": cam_tracks},
        "clips": {"motion": motions, "face": faces, "camera": cameras, "subCamera": subs},
        "cameraPaths": [{"hash": h, "name": forge(h)} for h in cam_paths],
        "subCameraPaths": [{"hash": h, "name": forge(h)} for h in sub_paths],
        "vocals": [{"id": v["id"], "type": v["musicVocalType"], "assetbundleName": v["assetbundleName"],
                    # game characters only: an outside character's id (GUMI is 1) isn't a game character's
                    # (pjsk_mv_package.py names both from the master data)
                    "characters": [c["characterId"] for c in v["characters"] if c["characterType"] == "game_character"]}
                   for v in vocals],
        "sources": hashes,
        "body": BODY,
        "face": FACE,
    }
    meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=1))
    return {"mv": mv, "dest": dest, "meta": meta, "src": src}


def run_unity(unity: Path, project: Path, method: str, env_var: str, job: dict, log: Path) -> None:
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
        json.dump(job, f)
    env = dict(os.environ, **{env_var: f.name})
    for attempt in range(2):  # the licensing client sometimes times out at start-up (exit 199)
        r = subprocess.run([str(unity), "-batchmode", "-nographics", "-quit", "-projectPath", str(project),
                            "-executeMethod", method, "-logFile", str(log)], env=env)
        if r.returncode != 199:
            break
    if r.returncode != 0:
        raise RuntimeError(f"{method} exited {r.returncode}; see {log}")


def bake_and_sample(work: list[dict], bundles: Path, unity: Path, project: Path, logs: Path, sample_only: bool = False) -> None:
    body, face = str(bundles / BODY), str(bundles / FACE)
    bakes = [{"out": str(w["dest"] / "motion"), "body": body, "prefab": "body", "clipBundle": str(w["src"]["character"]),
              "clips": w["meta"]["clips"]["motion"]} for w in work if w["meta"]["clips"]["motion"] and not sample_only]
    jobs = []
    for w in work:
        m = w["meta"]
        if m["clips"].get("subCamera"):
            jobs.append({"fps": 60, "out": str(w["dest"] / "camera"), "clipBundle": str(w["src"]["camera"]),
                         "clips": m["clips"]["subCamera"], "paths": m["subCameraPaths"]})
        if m["clips"]["camera"]:
            jobs.append({"fps": 60, "out": str(w["dest"] / "camera"), "clipBundle": str(w["src"]["camera"]),
                         "clips": m["clips"]["camera"], "paths": m["cameraPaths"]})
        if m["clips"]["face"]:
            jobs.append({"fps": 60, "out": str(w["dest"] / "face"), "clipBundle": str(w["src"]["character"]),
                         "clips": m["clips"]["face"], "prefabBundle": face, "prefab": "face", "renderer": "Face"})
    tag = f"{work[0]['mv']}-{work[-1]['mv']}"
    if bakes:
        run_unity(unity, project, "MvBake.Run", "MB_JOB", {"fps": 30, "bakes": bakes}, logs / f"bake-{tag}.log")
    if jobs:
        run_unity(unity, project, "MvSample.Run", "MS_JOB", {"jobs": jobs}, logs / f"sample-{tag}.log")


CAMERA, GAMEOBJECT, BEHAVIOUR = 20, 1, 114  # generic binding typeIDs
FIELD_OF_VIEW, M_ENABLED, M_ISACTIVE = (zlib.crc32(s) for s in (b"field of view", b"m_Enabled", b"m_IsActive"))
# SubCamera's switches (SubCamera.LateUpdate, RVA 0x561D194: activeTarget -> the Camera LookAt(target); useCameraParam ->
# FOV = cameraParameter.localPosition.z x 100); both off in the SubCamera rig prefab
ACTIVE_TARGET, USE_CAMERA_PARAM = zlib.crc32(b"activeTarget"), zlib.crc32(b"useCameraParam")


def camera_fields(w: dict) -> None:
    """For each camera clip that animates its Camera or SubCamera component, add to camera/<clip>.json, on MvSample's
    60 fps frames: the Camera's field of view ("fov"), whether the camera draws ("on": the Camera enabled and its
    GameObjects active), and SubCamera's "activeTarget" and "useCameraParam" switches."""
    env = UnityPy.load(str(w["src"]["camera"]))
    names = set(w["meta"]["clips"]["camera"]) | set(w["meta"]["clips"].get("subCamera", []))
    for o in env.objects:
        if o.type.name != "AnimationClip":
            continue
        ct = o.read_typetree()
        if ct["m_Name"] not in names:
            continue
        binds = ct["m_ClipBindingConstant"]["genericBindings"]
        if not any(b["typeID"] in (CAMERA, BEHAVIOUR, GAMEOBJECT) for b in binds):
            continue
        _, vals, _ = UA.decode_clip(ct, 60)
        rows, i = {}, 0
        for b in binds:
            n = {1: 3, 2: 4, 3: 3, 4: 3}.get(b["attribute"], 1) if b["typeID"] == 4 else 1
            rows[(b["path"], b["typeID"], b["attribute"])] = i
            i += n
        fov = [vals[r] for (_p, ty, at), r in rows.items() if ty == CAMERA and at == FIELD_OF_VIEW]
        on = np.ones(vals.shape[1], bool)
        for (_p, ty, at), r in rows.items():
            if (ty == CAMERA and at == M_ENABLED) or (ty == GAMEOBJECT and at == M_ISACTIVE):
                on &= vals[r] > 0.5
        path = w["dest"] / "camera" / f"{ct['m_Name']}.json"
        d = json.loads(path.read_text())
        if vals.shape[1] != d["frames"]:
            raise ValueError(f"{ct['m_Name']}: {vals.shape[1]} decoded frames, {d['frames']} sampled")
        if fov:
            d["fov"] = [round(float(x), 4) for x in fov[0]]
        d["on"] = [int(x) for x in on]
        for key, attr in (("activeTarget", ACTIVE_TARGET), ("useCameraParam", USE_CAMERA_PARAM)):
            rs = [r for (_p, ty, at), r in rows.items() if ty == BEHAVIOUR and at == attr]
            if rs:
                d[key] = [int(v > 0.5) for v in vals[rs[0]]]
        path.write_text(json.dumps(d))


def record_motions(w: dict) -> None:
    """Each baked clip's status in mv.json: a dance, or a layer ("still": no joint moves 5 cm, e.g. a bone-scale clip on
    a second Character track), and which Character tracks use it (a few clips are on none)."""
    used: dict[str, list[str]] = {}
    for t in w["meta"]["tracks"]["character"]:
        for c in t["clips"]:
            if c["clip"]:
                used.setdefault(c["clip"], []).append(t["name"])
    info = {}
    for name in w["meta"]["clips"]["motion"]:
        j = json.loads((w["dest"] / "motion" / f"{name}.json").read_text())
        info[name] = {"still": j.get("still", False), "frames": j["frames"], "tracks": used.get(name, [])}
    w["meta"]["motions"] = info
    layers = [n for n, v in info.items() if v["still"]]
    if layers:
        print(f"[{w['mv']}] layers, not dances: {' '.join(layers)}")


def decode_vocals(w: dict, vgmstream: Path) -> None:
    vdir = w["dest"] / "vocal"
    vdir.mkdir(exist_ok=True)
    for v in w["meta"]["vocals"]:
        ab = v["assetbundleName"]
        target = vdir / f"{ab}.m4a"
        if target.exists():
            continue
        env, _ = read_bundle(w["src"][f"vocal:{ab}"])
        with tempfile.TemporaryDirectory() as tmp:
            acb = None
            for o in env.objects:
                if o.type.name == "TextAsset":
                    raw = o.read_typetree(wrap=False)["m_Script"]
                    raw = raw.encode("utf-8", "surrogateescape") if isinstance(raw, str) else bytes(raw)
                    acb = Path(tmp) / o.read().m_Name
                    acb.write_bytes(raw)
            if acb is None:
                raise ValueError(f"no .acb in music/long/{ab}")
            subprocess.run(["node", str(VGMSTREAM_DRIVER), str(vgmstream), tmp, str(acb), "--", "-o", "out.wav", acb.name],
                           check=True, capture_output=True)
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(Path(tmp) / "out.wav"), "-c:a", "aac",
                            "-b:a", "160k", str(target)], check=True)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("ids", nargs="*")
    ap.add_argument("--all", action="store_true", help="every MV with an mv_data bundle under --bundles")
    ap.add_argument("--bundles", type=Path, required=True)
    ap.add_argument("--master", type=Path, help="pjsk_fetch.py master dir (default: <bundles>/../master)")
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--unity", type=Path, required=True)
    ap.add_argument("--project", type=Path, required=True)
    ap.add_argument("--vgmstream", type=Path, default=ROOT / ".inspect-tmp" / "tools" / "vgmstream-wasm" / "vgmstream-cli.js")
    ap.add_argument("--batch", type=int, default=20, help="MVs per Unity run")
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--sample-only", action="store_true",
                    help="keep the baked dances (motion/), only sample the cameras and faces again (after a clip-choice fix)")
    a = ap.parse_args()
    master = a.master or a.bundles.parent / "master"
    vocals_all = json.loads((master / "musicVocals.json").read_text())
    musics = {m["id"]: m for m in json.loads((master / "musics.json").read_text())}
    ids = sorted(p.name for p in (a.bundles / "live_pv/mv_data").iterdir()) if a.all else a.ids
    logs = a.out / "_logs"
    logs.mkdir(parents=True, exist_ok=True)
    work = []
    for n, mv in enumerate(ids, 1):
        vocals = [v for v in vocals_all if v["musicId"] == int(mv)]
        try:
            w = prepare(mv, a.bundles, a.out, vocals, musics, a.force)
        except Exception as e:  # one bad MV doesn't stop the rest; it stays incomplete and is reported
            print(f"[{mv}] prepare failed: {e}")
            continue
        if w:
            work.append(w)
            c = w["meta"]["clips"]
            print(f"[{mv}] {n}/{len(ids)} planned: {len(c['motion'])} dances, {len(c['face'])} faces, "
                  f"{len(c['camera'])} camera clips, {len(w['meta']['vocals'])} vocals")
        else:
            print(f"[{mv}] {n}/{len(ids)} up to date or skipped")
    print(f"{len(work)} MVs to export")
    failed = []
    for i in range(0, len(work), a.batch):
        batch = work[i:i + a.batch]
        print(f"baking and sampling {batch[0]['mv']}-{batch[-1]['mv']} in Unity ({len(batch)} MVs)...")
        try:
            bake_and_sample(batch, a.bundles, a.unity, a.project, logs, a.sample_only)
            done = batch
        except Exception as e:
            # one MV can sink a whole Unity run: redo the batch one MV at a time
            print(f"batch {batch[0]['mv']}-{batch[-1]['mv']} failed ({e}); retrying its MVs one by one")
            done = []
            for w in batch:
                try:
                    bake_and_sample([w], a.bundles, a.unity, a.project, logs, a.sample_only)
                    done.append(w)
                except Exception as e2:
                    print(f"[{w['mv']}] failed: {e2}")
                    failed.append(w["mv"])
        for w in done:
            record_motions(w)
            try:
                camera_fields(w)
            except Exception as e:
                print(f"[{w['mv']}] camera fields failed: {e}")
                failed.append(w["mv"])
                continue
            try:
                decode_vocals(w, a.vgmstream)
            except Exception as e:
                print(f"[{w['mv']}] vocals failed: {e}")
                failed.append(w["mv"])
                continue
            w["meta"]["complete"] = True
            (w["dest"] / "mv.json").write_text(json.dumps(w["meta"], ensure_ascii=False, indent=1))
        print(f"exported {min(i + a.batch, len(work))}/{len(work)} (batch {batch[0]['mv']}-{batch[-1]['mv']})")
    if failed:
        print("failed:", " ".join(failed))
        sys.exit(1)


if __name__ == "__main__":
    main()
