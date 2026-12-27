#!/usr/bin/env python3
"""Puts the game data the Mac app reads into its StreamingAssets (README "Building the Mac app").

A player has no project folder, no hasu-web-reader checkout and no ~/.cache/hasu-campus (HasuPaths.cs): it reads its
own copy of the pieces it uses, laid out as on this machine:

    StreamingAssets/project/          campus_manifest.json (bundle paths relative to StreamingAssets), Local/, data/campus/
    StreamingAssets/hasu-web-reader/  data-inspect/ios-full/… (the manifest's bundles), public/assets/… (the asset store's
                                      pieces the walk reads), public/data/… (the scenarios it plays, live_costumes.json),
                                      src/live/stageCameras.json
    StreamingAssets/cache/            live/fes-20251228/*.ogg (The Buds' songs, tools/make_live_audio.py)

The private pieces are left out (the user, 2026-12-26): the 蓮を散歩 mirror's lake (Local/lake.bin: no fishing), the
movie's songs, credits and the Hikari dance track (hikari*, hanasakeba*), and FOT-RODIN. The packaging fails if one is
found in the app anyway. Other files are cloned (APFS clonefile), so they take no extra space.

The bundles are the game's iOS builds, and a macOS player refuses them: "created for another build target that is not
compatible with this platform. File's Build target is: 9" (2026-12-26; the editor doesn't check). So the app gets
copies re-marked StandaloneOSX: each serialized file's target platform 9 → 2, everything else byte for byte (UnityPy
re-reads every object unchanged), packed again with LZ4 and without the game's 2-byte prefix (the user's OK,
2026-12-26). Apple silicon draws their Metal shaders and ASTC textures as the editor does. The patched copies are kept in
out/mac-bundles/ and redone only when their source changes. The dump itself is never written.

The app stays in the git-ignored out/: it's game data, never committed or uploaded.

Usage: uv run --with UnityPy==1.25.4 python -I tools/package_mac.py [--app out/build/HasuCampus.app]
"""
from __future__ import annotations

import argparse
import ctypes
import fnmatch
import json
import os
import plistlib
import re
import shutil
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MAIN = Path(os.environ.get("HASU_WEB_READER", Path.home() / "github" / "hasu-web-reader"))
STORE = MAIN / "public" / "assets"
CACHE = Path.home() / ".cache" / "hasu-campus"
LIVE = "fes-20251228"  # The Buds after Snowmelt (BudsShow)
EDITOR = Path(os.environ.get("UNITY_EDITOR", MAIN / ".inspect-tmp" / "unity-2022.3.62f2" / "2022.3.62f2" / "Unity.app" / "Contents" / "MacOS" / "Unity"))
# the Universal non-development Mono player BuildMac builds from
TEMPLATE = (EDITOR.parent.parent / "PlaybackEngines" / "MacStandaloneSupport" / "Variations"
            / "macos_x64arm64_player_nondevelopment_mono" / "UnityPlayer.app" / "Contents" / "MacOS" / "UnityPlayer")

# never in the app, anywhere in it (matched against each file's name, lower case)
PRIVATE = ["lake.bin", "hikari*", "hanasakeba*", "*rodin*", "*.mkv"]
# Local/ folders that are working files, not read by the walk
LOCAL_SKIP = ["unity-refs", "handoffs"]
# of the recording's folder, what LiveRecording, LiveChunks and LiveAudience read (not the browser's audio.m4a, DMX,
# karaoke, renderers or screens)
LIVE_PARTS = ["index.json", "expressions.json", "items.json", "audience.json", "audience", "motion", "sub", "lip"]
# the asset store's pieces read at run time (AssetStore.Root): the crowd, faces, props, emotions, live costumes' avatars
STORE_DIRS = ["live/crowd", "live/face", "3d/emotions"]
STORE_FILES = ["live/item/items.json"]

_clonefile = getattr(ctypes.CDLL(None, use_errno=True), "clonefile", None)

# the re-marked bundles (module docstring), by their path under the hasu-web-reader checkout
PATCHED = ROOT / "out" / "mac-bundles"
IOS, STANDALONE_OSX = 9, 2  # UnityEngine BuildTarget


def remark(src: str, dst: str) -> str:
    """One bundle re-marked StandaloneOSX into dst, unless dst is newer than src; why it failed, or ""."""
    import UnityPy
    from UnityPy.files import SerializedFile

    s, d = Path(src), Path(dst)
    if d.exists() and d.stat().st_mtime >= s.stat().st_mtime:
        return ""
    data = s.read_bytes()
    env = UnityPy.load(data[2:] if data[2:9] == b"UnityFS" else data)
    for f in env.file.files.values():
        if isinstance(f, SerializedFile):
            if f._m_target_platform not in (IOS, STANDALONE_OSX):
                return f"{src}: target {f._m_target_platform}"
            f._m_target_platform = STANDALONE_OSX
            f.mark_changed()
    d.parent.mkdir(parents=True, exist_ok=True)
    tmp = d.with_suffix(".tmp")
    tmp.write_bytes(env.file.save(packer="lz4"))
    os.replace(tmp, d)
    return ""


def copy(src: Path, dst: Path) -> int:
    """Copy one file (an APFS clone where it can); its size."""
    dst.parent.mkdir(parents=True, exist_ok=True)
    if dst.exists():
        dst.unlink()
    if _clonefile is None or _clonefile(os.fsencode(src), os.fsencode(dst), 0) != 0:
        shutil.copy2(src, dst)
    return src.stat().st_size


def copy_tree(src: Path, dst: Path, skip=lambda p: False) -> int:
    total = 0
    for f in sorted(src.rglob("*")):
        if f.is_file() and not skip(f):
            total += copy(f, dst / f.relative_to(src))
    return total


def private(path: Path) -> bool:
    """Whether any part of a path is private: a file's name, or a folder it's in (Local/hikari-credits/0.png)."""
    return any(fnmatch.fnmatch(part.lower(), p) for part in path.parts for p in PRIVATE)


def need(path: Path, hint: str) -> Path:
    if not path.exists():
        sys.exit(f"package_mac: missing {path} ({hint})")
    return path


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--app", type=Path, default=ROOT / "out" / "build" / "HasuCampus.app")
    args = ap.parse_args()
    data = need(args.app, "build it first: tools/build_mac.mjs") / "Contents" / "Resources" / "Data"
    sa = need(data, "not a Unity Mac player") / "StreamingAssets"
    if sa.exists():
        shutil.rmtree(sa)
    hwr = sa / "hasu-web-reader"
    sizes: dict[str, int] = {}

    # the bundles, and the manifest naming them relative to StreamingAssets
    manifest = json.loads(need(ROOT / "campus_manifest.json", "uv run tools/make_manifest.py").read_text())
    main_abs = Path(os.path.abspath(MAIN))

    def rel(p: str) -> str:
        path = Path(os.path.abspath(p))
        if not path.is_relative_to(main_abs):
            sys.exit(f"package_mac: a bundle outside {main_abs}: {p}")
        return (Path("hasu-web-reader") / path.relative_to(main_abs)).as_posix()

    files = sorted({f for g in manifest["groups"] for f in g["files"]})
    for f in files:
        need(Path(f), "the game dump")
    patched = {f: PATCHED / Path(rel(f)).relative_to("hasu-web-reader") for f in files}
    with ProcessPoolExecutor() as pool:
        errors = [e for e in pool.map(remark, files, map(str, patched.values()), chunksize=32) if e]
    if errors:
        sys.exit("package_mac: bundles not for iOS:\n  " + "\n  ".join(errors[:5]))
    sizes["bundles"] = sum(copy(patched[f], sa / rel(f)) for f in files)
    for g in manifest["groups"]:
        g["main"] = rel(g["main"])
        g["files"] = [rel(f) for f in g["files"]]
    manifest["outDir"] = ""
    (sa / "project").mkdir(parents=True, exist_ok=True)
    (sa / "project" / "campus_manifest.json").write_text(json.dumps(manifest, ensure_ascii=False))

    # this project's Local/ (the setup tools' output) and data/campus
    local = need(ROOT / "Local", "README, Setting up")
    sizes["Local"] = copy_tree(local, sa / "project" / "Local",
                               lambda f: f.relative_to(local).parts[0] in LOCAL_SKIP or private(f.relative_to(local)))
    sizes["data/campus"] = copy_tree(need(ROOT / "data" / "campus", "tools/make_campus_npcs.py"),
                                     sa / "project" / "data" / "campus")

    # the asset store's pieces, the recording, the site's data the walk reads
    store_out = hwr / "public" / "assets"
    n = 0
    for d in STORE_DIRS:
        n += copy_tree(need(STORE / d, "hasu-web-reader's local store"), store_out / d)
    for f in STORE_FILES:
        n += copy(need(STORE / f, "hasu-web-reader's local store"), store_out / f)
    for f in sorted((STORE / "live" / "costume").glob("*/*_avatar.json")):
        n += copy(f, store_out / f.relative_to(STORE))
    sizes["asset store"] = n
    live = need(STORE / "live" / LIVE, "hasu-web-reader's local store")
    n = 0
    for part in LIVE_PARTS:
        src = live / part
        n += copy_tree(src, store_out / "live" / LIVE / part) if src.is_dir() else copy(need(src, "the recording"), store_out / "live" / LIVE / part)
    sizes["recording"] = n
    # the story scenes the walk plays (the slugs its scripts name)
    slugs = sorted({m for f in (ROOT / "Assets" / "Campus" / "Scripts").rglob("*.cs")
                    for m in re.findall(r'"(\d{3}-ep\d+-part\d+)"', f.read_text(encoding="utf-8"))})
    n = sum(copy(need(MAIN / "public" / "data" / "scenarios" / f"{s}.json", "hasu-web-reader's scenarios"),
                 hwr / "public" / "data" / "scenarios" / f"{s}.json") for s in slugs)
    n += copy(need(MAIN / "public" / "data" / "live_costumes.json", "hasu-web-reader"), hwr / "public" / "data" / "live_costumes.json")
    n += copy(need(MAIN / "src" / "live" / "stageCameras.json", "hasu-web-reader"), hwr / "src" / "live" / "stageCameras.json")
    sizes[f"site data ({len(slugs)} scenes)"] = n

    # The Buds' songs (without them a song refuses to start)
    oggs = sorted((CACHE / "live" / LIVE).glob("*.ogg"))
    if not oggs:
        print(f"package_mac: no songs in {CACHE / 'live' / LIVE}: The Buds' show won't start (tools/make_live_audio.py)")
    sizes[f"songs ({len(oggs)})"] = sum(copy(f, sa / "cache" / "live" / LIVE / f.name) for f in oggs)

    # The executable as the player template ships it. Unity re-signs its copy ad hoc with the bundle sealed in, so its
    # hash changes with every change to the build, and this Mac's Santa allows an ad-hoc binary by its hash: the template's
    # (the same code, signed on its own) is approved once (the user, 2026-12-26) and stays the same until Unity does.
    plist = plistlib.loads((args.app / "Contents" / "Info.plist").read_bytes())
    exe = args.app / "Contents" / "MacOS" / plist["CFBundleExecutable"]
    if not TEMPLATE.exists():
        sys.exit(f"package_mac: no player template at {TEMPLATE} (UNITY_EDITOR)")
    copy(TEMPLATE, exe)

    leaked = [f for f in sa.rglob("*") if f.is_file() and private(f.relative_to(sa))]
    if leaked:
        shutil.rmtree(sa)
        sys.exit("package_mac: private files got in (removed StreamingAssets): " + ", ".join(map(str, leaked[:5])))
    for k, v in sizes.items():
        print(f"  {k}: {v / 1e6:.0f} MB")
    print(f"package_mac: {sum(sizes.values()) / 1e9:.2f} GB in {sa}")


if __name__ == "__main__":
    main()
