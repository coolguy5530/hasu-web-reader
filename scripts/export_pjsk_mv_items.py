#!/usr/bin/env python3
"""Export a Project Sekai MV's props (the game's MusicItems: guitars, drums, mics, chairs…) from its bundles into the
stage's own format (`pjsk-3d-stage/1`, export_pjsk_mv_stage.py), so the player loads them as a second environment
(src/mv/MvStage.ts, docs/pjsk-mv.md "Props"):

  <out>/stage.glb    one root per prop, named after its timeline track: `MusicItem<n>_<k>`, position n's k-th item
                     (MusicVideoData.characterInfos[n].musicItemInfos[k].id, the prefab live_pv/model/music_item/<id>)
  <out>/stage.json   materials, nodes, roots, and the props' tracks: the `MusicItem<n>_<k>` AnimationTracks of the MV's
                     character timeline (live_pv/timeline/<mv>/character; clips `prop_<mv>_<nn>`), each moving its prop's
                     Position / PositionOffset frame like a dancer's and its parts. `items` lists each prop's position,
                     item id, the original dancer's game character id and height in metres (the game scales the prop's Position node by it:
                     MusicItemModel.SetScaleAdjust, RVA 0x562E31C, localScale = one × height).
  <out>/tex/         the props' textures (WebP, and KTX2 for ASTC)

An MV without props writes nothing (and removes an old export). The dancer's height: characterInfos[n].id is a
gameCharacterUnits id, its gameCharacter's height (cm) in the EN master data.

  uv run --group pjsk --with pygltflib python -I scripts/export_pjsk_mv_items.py --bundles <data-inspect/pjsk/bundles> \\
      --master <data-inspect/pjsk/master> --mv 63 --out <public/assets/pjsk/mv/0063/items>
"""
from __future__ import annotations

import argparse
import collections
import json
import shutil
import subprocess
import sys
from pathlib import Path

import UnityPy

sys.path.insert(0, str(Path(__file__).resolve().parent))
import pygltflib as G  # noqa: E402
from export_pjsk_mv_stage import FORMAT, MvStageExporter, closure, timeline_tracks  # noqa: E402

MAIN = Path.home() / "github" / "hasu-web-reader"


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--bundles", type=Path, required=True)
    ap.add_argument("--master", type=Path, default=MAIN / "data-inspect" / "pjsk" / "master")
    ap.add_argument("--mv", required=True)
    ap.add_argument("--out", type=Path, required=True)
    a = ap.parse_args()
    mv = f"{int(a.mv):04d}"
    data = None
    for o in UnityPy.load(str(a.bundles / f"live_pv/mv_data/{mv}")).objects:
        if o.type.name == "MonoBehaviour":
            tt = o.read_typetree()
            if "stageInfo" in tt:
                data = tt
    if data is None:
        raise SystemExit(f"no MusicVideoData in live_pv/mv_data/{mv}")
    props = [(n, k, it["id"]) for n, ci in enumerate(data["characterInfos"]) for k, it in enumerate(ci.get("musicItemInfos") or [])]
    if not props:
        if a.out.exists():
            shutil.rmtree(a.out)
        print(f"MV {mv}: no props")
        return
    units = {u["id"]: u for u in json.loads((a.master / "gameCharacterUnits.json").read_text(encoding="utf-8"))}
    chars = {c["id"]: c for c in json.loads((a.master / "gameCharacters.json").read_text(encoding="utf-8"))}

    def character(n: int) -> tuple[int | None, float | None]:
        """Position n's original dancer: her game character id and height in metres."""
        u = units.get(data["characterInfos"][n]["id"])
        c = chars.get(u["gameCharacterId"]) if u else None
        return (c["id"] if c else None), (round(c["height"] / 100, 4) if c and c.get("height") else None)

    bundles = sorted({f"live_pv/model/music_item/{i:04d}" for _, _, i in props})
    # the props' motion is in the character timeline: fetched with the prop bundles (without it they'd stand at rest)
    missing = [b for b in [*bundles, f"live_pv/timeline/{mv}/character"] if not (a.bundles / b).exists()]
    if missing:
        subprocess.run([sys.executable, "-I", str(Path(__file__).with_name("pjsk_fetch.py")), "--out", str(a.bundles.parent), "get", *missing], check=True)
    files = closure(a.bundles, bundles)
    env = UnityPy.load(*map(str, files))

    def objects_of(bundle: str):
        f = env.files.get(str(a.bundles / bundle))
        cabs = set(getattr(f, "files", {}) or {})
        return [o for o in env.objects if o.assets_file.name in cabs]

    a.out.mkdir(parents=True, exist_ok=True)
    ex = MvStageExporter(env, a.out, {})
    g = ex.out.g
    g.samplers = [G.Sampler(magFilter=9729, minFilter=9987, wrapS=10497, wrapT=10497)]
    nodes = [G.Node(name="items", children=[])]
    node_defs: list[dict] = []
    items = []
    for n, k, item in props:
        binding = f"MusicItem{n}_{k}"
        objs = objects_of(f"live_pv/model/music_item/{item:04d}")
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
        # the prefab's own root, `item` (the bundle also holds its FBX's import, `mdl_itm_<nn>`)
        root = next((o for o in roots if o.read().m_GameObject.read().m_Name == "item"), roots[0] if roots else None)
        if root is None:
            ex.notes.append(f"{binding}: music_item/{item:04d} has no prefab root")
            continue
        ex.prefab(root, binding, nodes, node_defs, go_comp, trs)
        cid, h = character(n)
        items.append({"binding": binding, "position": n, "index": k, "item": item, "characterId": cid, "heightM": h})
    # the props draw with the character toon shader (Sekai/Live/Character/Toon), whose pass the stage exporter's
    # forward_state doesn't pick out (it read one without depth, both sides): its main pass writes depth by the
    # material's own _ZWrite, tests it, and culls back faces; a prop drawn without depth went behind her skirt
    for d in ex.mat_defs.values():
        if d.get("shader", "").startswith("Sekai/Live/Character/") and not d.get("transparent"):
            d["depthWrite"] = d["floats"].get("_ZWrite", 1.0) != 0
            d["depthTest"] = True
            d["side"] = "front"
    g.nodes = nodes
    g.scenes = [G.Scene(name="items", nodes=[0])]
    g.scene = 0
    ex.out.save(a.out / "stage.glb")
    ex.write_ktx2()
    tracks: list[dict] = []
    p = a.bundles / f"live_pv/timeline/{mv}/character"
    if p.exists():
        # only the MusicItem tracks resolve (resolve_stage finds their binding); the Character tracks are skipped.
        # `MusicItem<n>_<k>_MV` is bound to the same prop: its MeshEnable clips switch it off while its dancer's
        # CharacterMeshOffTrack hides her (0323's solo at 93 s)
        tracks = timeline_tracks(p, lambda track, b, cls: ex.resolve_stage(track.removesuffix("_MV"), b, cls) if track.startswith("MusicItem") else "a dancer's track", ex.notes, "character")
    else:
        raise SystemExit(f"MV {mv}: live_pv/timeline/{mv}/character didn't fetch; props not exported")
    report = {"mv": mv, "items": [(i["binding"], i["item"]) for i in items], "nodes": len(nodes), "materials": len(ex.mat_defs),
              "textures": len(ex.tex_files), "tracks": len(tracks), "stats": dict(ex.stats),
              "notes": [x for x in ex.notes if "a dancer's track" not in x]}
    out = {"format": FORMAT, "materials": ex.mat_defs, "nodes": node_defs, "roots": ex.roots, "tracks": tracks,
           "monitors": [], "lightTracks": [], "items": items, "report": report}
    (a.out / "stage.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    print(json.dumps(report, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
