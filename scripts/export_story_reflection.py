#!/usr/bin/env python3
"""Export the story scene's generated skybox reflection, for the story sets' URP Lit materials.

The story plays in the APK's level9 (StoryScene, in assets/bin/Data/data.unity3d). It has no reflection probes, so
URP gives every renderer RenderSettings' generated skybox reflection (m_DefaultReflectionMode 0,
m_GeneratedSkyboxReflection: a 128 x 128 cubemap, ETC2 RGB, 8 mips, m_LightmapFormat 7 = double-LDR, so the shaders
read it × 2 in this gamma-space project; m_ReflectionIntensity 1). The RS_LightBake_Ref floors and windows of 4 story
sets reflect it (stageLighting.propLightbakeMaterial; StageCanvas reads the faces and keeps the decode, intensity and
the scene's ambient probe, m_AmbientProbe, as constants). Writes the six mip-0 faces (+X, -X, +Y, -Y, +Z, -Z in
Unity's axes, rows as stored, like export_live_stage.py's probes) as
<out>/skybox_reflection_<0-5>.png, and prints the RenderSettings values the reader keeps.

  uv run python -I scripts/export_story_reflection.py [--apk .inspect-tmp/llll-alfa/dl/L4-5.1.0-localify-patched.apk]
      [--out public/assets/story/scene]

The APK is untrusted input: run with `python -I`.
"""
from __future__ import annotations

import argparse
import io
import json
import sys
import tempfile
import zipfile
from pathlib import Path

import texture2ddecoder
import UnityPy
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_APK = ROOT / ".inspect-tmp" / "llll-alfa" / "dl" / "L4-5.1.0-localify-patched.apk"
DATA = "assets/bin/Data/data.unity3d"
ETC2_RGB = 45  # TextureFormat


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--apk", type=Path, default=DEFAULT_APK)
    ap.add_argument("--out", type=Path, default=ROOT / "public" / "assets" / "story" / "scene")
    args = ap.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        with zipfile.ZipFile(args.apk) as z:
            z.extract(DATA, tmp)
        env = UnityPy.load(str(Path(tmp) / DATA))
        level = [o for o in env.objects if o.assets_file.name == "level9"]
        rs = next(o for o in level if o.type.name == "RenderSettings").read_typetree()
        if rs["m_DefaultReflectionMode"] != 0:
            sys.exit(f"level9 reflects a custom cubemap (mode {rs['m_DefaultReflectionMode']}), not its skybox")
        pid = rs["m_GeneratedSkyboxReflection"]["m_PathID"]
        cube = next(o for o in level if o.path_id == pid and o.type.name == "Cubemap")
        tt = cube.read_typetree()
        c = cube.read()
        w, h, mips = c.m_Width, c.m_Height, max(1, c.m_MipCount)
        if int(c.m_TextureFormat) != ETC2_RGB or tt.get("m_LightmapFormat") != 7:
            sys.exit(f"cubemap format {int(c.m_TextureFormat)}, usage {tt.get('m_LightmapFormat')}: not the ETC2 double-LDR "
                     "this script and StageCanvas expect")
        data = bytes(c.image_data or b"")
        sd = getattr(c, "m_StreamData", None)
        if not data and sd is not None and sd.size:  # pixels in level9.resS
            from UnityPy.helpers import ResourceReader
            data = bytes(ResourceReader.get_resource_data(sd.path, c.object_reader.assets_file, sd.offset, sd.size))
        level_bytes = lambda i: ((max(1, w >> i) + 3) // 4) * ((max(1, h >> i) + 3) // 4) * 8  # noqa: E731
        face_bytes = sum(level_bytes(i) for i in range(mips))
        if len(data) < 6 * face_bytes:
            sys.exit(f"cubemap: {len(data)} bytes for 6 x {face_bytes}")
        args.out.mkdir(parents=True, exist_ok=True)
        for f in range(6):
            mip0 = data[f * face_bytes: f * face_bytes + level_bytes(0)]
            img = Image.frombuffer("RGBA", (w, h), texture2ddecoder.decode_etc2(mip0, w, h), "raw", "BGRA").convert("RGB")
            buf = io.BytesIO()
            img.save(buf, format="PNG", optimize=True)
            (args.out / f"skybox_reflection_{f}.png").write_bytes(buf.getvalue())
        print(json.dumps({"faces": str(args.out / "skybox_reflection_<0-5>.png"), "size": [w, h], "mips": mips,
                          "reflectionIntensity": rs["m_ReflectionIntensity"], "decode": 2.0,
                          "ambientMode": rs["m_AmbientMode"], "ambientIntensity": rs["m_AmbientIntensity"],
                          "ambientProbe": [round(v, 6) for v in rs["m_AmbientProbe"].values()]}, indent=1))


if __name__ == "__main__":
    main()
