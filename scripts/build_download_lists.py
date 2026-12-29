#!/usr/bin/env python3
"""
Build the downloads' file lists (docs/standalone-app.md, phase 0.5; docs/asset-server.md, "Downloads"):
public/data/downloads/story/<slug>.json for every compiled story part and public/data/downloads/live/<id>.json for every
Fes×LIVE and With×MEETS, each the bucket files that part or live loads, with their sizes, so the app can say how big a
download is (the game's TPopupConfirmMovieDownload) and fetch it whole.

From the bucket's own listing (`gcloud storage ls -l`), so every file listed is there:
- a story part: every bucket path its compiled scenario names (a folder: its files), each costume's and prop's GLB as
  the choices the reader picks between (plain, ASTC, ASTC lo + its top mips, ASTC at 256 px; downloads.ts takes one by
  the device and the quality setting) and each
  background as WebP or ASTC, the costumes' cloth and avatar JSON, the motions' sound effect waves
  (3d/metadata/motion_se.json), the tears it sheds, and the reverbs, reflection images and novel font every part may use;
- a live: its own folder (less what the viewer doesn't read: lighting/, keyposes, beats, moves, and PNGs a WebP stands
  in for since 2026-12-21), its venue (stage, its particles, crowd, the timed set), its screens' clips, props and items,
  its members' costumes (as choices, with face, cloth and avatar JSON), and any other listed bucket path its JSON names.

What a list misses, the app adds while the download plays online (sw/sw.ts). Run after uploads that add files a part
or a live loads (`uv run scripts/build_download_lists.py`), and commit public/data/downloads/.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BUCKET = "gs://hasu-archive-assets"
OUT = ROOT / "public" / "data" / "downloads"
SCENARIOS = ROOT / "public" / "data" / "scenarios"
WORK = ROOT / ".inspect-tmp" / "download-lists"

LISTED = ["3d/costume/", "3d/ppadv/", "3d/motions/", "3d/emotions/", "3d/tears/", "3d/metadata/", "story/", "sound/effects/",
          "bgm/", "assets/charaicon/", "live/"]
LIVE_ID = re.compile(r"^(fes|wm)-\d{8}(-\d+)?$")
# a live folder's files the viewer doesn't read (2026-12-27: src/live has no reader for them)
LIVE_SKIP = re.compile(r"^(lighting/|keyposes\.json$|beats\.json$|moves\.json$)")
# shared files every live may use: the UI's sprites, the foot shadow, the probes' decoding, the effect forms, the items'
# table (LiveStage.ts)
LIVE_SHARED_PREFIXES = ["live/ui/", "live/icons/", "live/shadow/"]
LIVE_SHARED_FILES = ["live/stage/probe-decode.json", "live/effect_forms.json", "live/item/items.json"]
# the reflection cubemap story props are lit with (storyPropLighting.ts), and novel mode's font (NovelPage.tsx), which
# the reader loads with every part
STORY_ALWAYS = [f"story/scene/skybox_reflection_{i}.png" for i in range(6)] + ["story/novel/KleeOne-SemiBold-novel.woff2"]


def gcloud_ls(prefix: str) -> dict[str, int]:
    out = subprocess.run(["gcloud", "storage", "ls", "-l", "-r", f"{BUCKET}/{prefix}**"], capture_output=True, text=True,
                         check=True).stdout
    sizes: dict[str, int] = {}
    for line in out.splitlines():
        parts = line.split()
        if len(parts) == 3 and parts[2].startswith(f"{BUCKET}/"):
            sizes[parts[2][len(BUCKET) + 1:]] = int(parts[0])
    return sizes


def listing() -> dict[str, int]:
    sizes: dict[str, int] = {}
    with concurrent.futures.ThreadPoolExecutor(8) as pool:
        for part in pool.map(gcloud_ls, LISTED):
            sizes.update(part)
    return sizes


def generations(pattern: str) -> dict[str, str]:
    """Bucket paths -> their objects' generation (changes with every upload)."""
    out = subprocess.run(["gcloud", "storage", "ls", "--json", f"{BUCKET}/{pattern}"], capture_output=True, text=True, check=True).stdout
    return {o["metadata"]["name"]: str(o["metadata"]["generation"]) for o in json.loads(out or "[]") if o.get("type") == "cloud_object"}


def fetch_json(paths: list[str], gens: dict[str, str]) -> dict[str, object]:
    """Bucket JSON files, copied under .inspect-tmp/download-lists/ (game data: never committed) and fetched again when the
    object's generation changed (a re-export), so a list is never built from an old index.json. Not the main checkout's
    store: sessions can't write it, and gcloud decodes the gzip-encoded JSON, so its copies can't be checked by MD5."""
    def one(path: str):
        local = WORK / path
        stamp = local.with_name(local.name + ".generation")
        gen = gens.get(path, "")
        if not local.exists() or not stamp.exists() or stamp.read_text() != gen:
            local.parent.mkdir(parents=True, exist_ok=True)
            subprocess.run(["gcloud", "storage", "cp", f"{BUCKET}/{path}", str(local)], capture_output=True, check=True)
            stamp.write_text(gen)
        try:
            return path, json.loads(local.read_text("utf-8"))
        except (OSError, ValueError):
            return path, None
    with concurrent.futures.ThreadPoolExecutor(16) as pool:
        return dict(pool.map(one, paths))


def strings(v):
    if isinstance(v, str):
        yield v
    elif isinstance(v, list):
        for x in v:
            yield from strings(x)
    elif isinstance(v, dict):
        for x in v.values():
            yield from strings(x)


class Lister:
    def __init__(self, sizes: dict[str, int]):
        self.sizes = sizes
        self.by_dir: dict[str, list[str]] = {}
        for p in sizes:
            self.by_dir.setdefault(p[: p.rfind("/") + 1], []).append(p)

    def new(self):
        return {"files": {}, "choices": {}}

    def add(self, out, path: str) -> bool:
        path = path.split("?")[0]
        if path in self.sizes:
            out["files"][path] = self.sizes[path]
            return True
        return False

    def add_folder(self, out, folder: str, glb_choices=True):
        """A folder's files; its GLBs as choices (plain / ASTC / ASTC lo + top mips)."""
        files = self.by_dir.get(folder, [])
        for p in files:
            if p.endswith(".glb") and glb_choices:
                stem = re.sub(r"_astc(_lo|_lo256|_mip0|_top256)?$", "", p[:-4])
                self.add_glb(out, stem + ".glb")
            elif not (p.endswith(".png") and p[:-4] + ".webp" in self.sizes):
                self.add(out, p)

    def add_glb(self, out, glb: str):
        """A costume's or prop's GLB as the reader's choices (StageCanvas.loadAstcGltfCached; deferredMip0.ts)."""
        stem = glb[:-4]
        if stem in out["choices"]:
            return
        pick = lambda *ps: [[p, self.sizes[p]] for p in ps] if all(p in self.sizes for p in ps) else None
        choice = {k: v for k, v in {
            "plain": pick(f"{stem}.glb"),
            "astc": pick(f"{stem}_astc.glb"),
            "astcLo": pick(f"{stem}_astc_lo.glb", f"{stem}_astc_mip0.glb"),
            # the Standard quality's (src/downloads/settings.ts): the 256 px GLB alone, its top levels left out
            "astcSmall": pick(f"{stem}_astc_lo256.glb"),
        }.items() if v}
        if choice:
            out["choices"][stem] = choice

    def add_background(self, out, webp: str):
        """A story background and its ASTC version (StageCanvas.tsx ktx2Url: `backgrounds/astc/<id>.ktx2`), as choices."""
        ktx2 = re.sub(r"/([^/]+)\.webp$", r"/astc/\1.ktx2", webp)
        choice = {k: [[p, self.sizes[p]]] for k, p in (("plain", webp), ("astc", ktx2)) if p in self.sizes}
        if choice:
            out["choices"][webp] = choice

    def add_costume(self, out, costume: str, live: bool):
        folder = f"3d/costume/{costume}/"
        self.add_glb(out, f"{folder}{costume}.glb")
        self.add(out, f"{folder}{costume}_materials.json")
        self.add(out, f"{folder}{costume}_avatar.json")
        self.add(out, f"live/cloth/{costume}_cloth.json")
        if live:
            self.add(out, f"live/face/{costume}_face.json")

    def finish(self, out) -> dict:
        files = sorted(out["files"].items())
        return {
            "v": 1,
            "files": [[p, s] for p, s in files],
            "choices": [out["choices"][k] for k in sorted(out["choices"])],
        }


def story_list(lst: Lister, scenario: dict, motion_se: dict, reverbs: list[str]) -> dict:
    out = lst.new()
    for s in set(strings(scenario)):
        if s.startswith("/assets/"):
            path = s[len("/assets/"):].split("?")[0]
            if path.endswith("/"):
                lst.add_folder(out, path)
            elif re.match(r"^3d/(costume|ppadv)/.*\.glb$", path):
                lst.add_glb(out, path)
            elif re.match(r"^story/backgrounds/[^/]+\.webp$", path):
                lst.add_background(out, path)
            else:
                lst.add(out, path)
        elif re.fullmatch(r"3d_costume_\d+", s):
            lst.add_costume(out, s, live=False)
        elif re.fullmatch(r"3d_tears_\d+", s):
            lst.add_folder(out, f"3d/tears/{s}/")
    # the motions' sound effects (motionSe.ts motionSeUrls)
    lst.add(out, "3d/metadata/motion_se.json")
    for path in list(out["files"]):
        m = re.search(r"(mot_[0-9_]+)\.glb$", path)
        for clip in (motion_se.get("motions", {}).get(m.group(1), {}) if m else {}).values():
            for ev in clip.get("events", []):
                cue = ev[1]
                waves = motion_se.get("cues", {}).get(cue, {}).get("waves", 1)
                for f in ([f"{cue}.webm"] if waves == 1 else [f"{cue}-{k}.webm" for k in range(waves)]):
                    lst.add(out, f"sound/effects/{f}")
    for p in reverbs + STORY_ALWAYS:
        lst.add(out, p)
    return lst.finish(out)


def live_list(lst: Lister, live: str, jsons: dict[str, object]) -> dict:
    out = lst.new()
    base = f"live/{live}/"
    for p in lst.sizes:
        if p.startswith(base):
            rest = p[len(base):]
            if LIVE_SKIP.match(rest) or (p.endswith(".png") and p[:-4] + ".webp" in lst.sizes):
                continue
            out["files"][p] = lst.sizes[p]
    index = jsons.get(f"{base}index.json") or {}
    stage = index.get("stage") if isinstance(index, dict) else None
    if stage:
        for p in [f"live/stage/{stage}.glb", f"live/stage/{stage}_timed.json", f"live/stage/{stage}_timed.glb",
                  f"live/stage-fx/{stage}.json", f"live/crowd/{stage}_audience.json", f"live/crowd/{stage}_audience.glb"]:
            lst.add(out, p)
        lst.add_folder(out, f"live/stage-fx/{stage}/", glb_choices=False)
        for p in lst.by_dir.get("live/crowd/", []):
            if p.startswith(f"live/crowd/{stage}_") and not (p.endswith(".png") and p[:-4] + ".webp" in lst.sizes):
                lst.add(out, p)
    for p in LIVE_SHARED_FILES:
        lst.add(out, p)
    for prefix in LIVE_SHARED_PREFIXES:
        for p in lst.sizes:
            if p.startswith(prefix) and not (p.endswith(".png") and p[:-4] + ".webp" in lst.sizes):
                lst.add(out, p)
    for m in (index.get("members", []) if isinstance(index, dict) else []):
        for c in m.get("costumes", []):
            if isinstance(c, dict) and c.get("costume"):
                lst.add_costume(out, c["costume"], live=True)
    props = jsons.get(f"{base}props.json")
    for e in (props.get("props", []) if isinstance(props, dict) else []):
        if isinstance(e, dict) and isinstance(e.get("prop"), int):
            lst.add_folder(out, f"live/prop/3d_prop_{e['prop']:03d}/")
    # any listed bucket path the live's JSON names, as itself or under live/ (screen clips, items, covers, TV pictures)
    for path, data in jsons.items():
        if not path.startswith(base) or data is None:
            continue
        for s in set(strings(data)):
            s = s.lstrip("/").removeprefix("assets/")
            if "." not in s[-6:]:
                continue
            for cand in (s, f"live/{s}", f"live/screen/{s}", f"live/tv/{s}", f"live/cover/{s}", f"live/item/{s}"):
                if lst.add(out, cand):
                    break
    for s in set(strings(jsons.get(f"{base}items.json") or {})):
        lst.add_folder(out, f"live/item/{s}/")
    return lst.finish(out)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--only", nargs="*", help="story slugs or live ids to build (default: all)")
    args = ap.parse_args()
    print("listing the bucket…", file=sys.stderr)
    sizes = listing()
    print(f"{len(sizes)} files listed", file=sys.stderr)
    lst = Lister(sizes)

    reverbs = [s[len("/assets/"):] for s in strings(json.loads((ROOT / "src/engine/reverbImpulses.json").read_text()))
               if s.startswith("/assets/")]
    gens = {**generations("live/*/*.json"), **generations("3d/metadata/motion_se.json")}
    motion_se = fetch_json(["3d/metadata/motion_se.json"], gens)["3d/metadata/motion_se.json"] or {}

    lives = sorted({p.split("/")[1] for p in sizes if p.startswith("live/") and p.count("/") >= 2
                    and LIVE_ID.match(p.split("/")[1]) and p.endswith("/index.json")})
    want = set(args.only or [])
    live_jsons = fetch_json([p for p in sizes if p.count("/") == 2 and p.endswith(".json")
                             and p.split("/")[1] in lives and (not want or p.split("/")[1] in want)
                             and not LIVE_SKIP.match(p.split("/")[2])], gens)

    (OUT / "story").mkdir(parents=True, exist_ok=True)
    (OUT / "live").mkdir(parents=True, exist_ok=True)
    total = {"story": 0, "live": 0}
    for f in sorted(SCENARIOS.glob("*.json")):
        if want and f.stem not in want:
            continue
        data = story_list(lst, json.loads(f.read_text("utf-8")), motion_se, reverbs)
        (OUT / "story" / f.name).write_text(json.dumps(data, separators=(",", ":")) + "\n")
        total["story"] += 1
    for live in lives:
        if want and live not in want:
            continue
        data = live_list(lst, live, live_jsons)
        (OUT / "live" / f"{live}.json").write_text(json.dumps(data, separators=(",", ":")) + "\n")
        total["live"] += 1
    print(f"wrote {total['story']} story parts and {total['live']} lives to {OUT.relative_to(ROOT)}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
