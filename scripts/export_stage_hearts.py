#!/usr/bin/env python3
"""School Idol Stage's hearts for the browser (docs/school-idol-stage.md): the QuestLiveHeart prefab, built into the client.

  uv run --group data scripts/export_stage_hearts.py

Writes public/assets/live/idol-stage/heart/heart.json and its textures:
  {"sprites": [{"uv", "size", "offset"} per rank, smallest first (_heartSpriteArray): its rectangle in sprites.webp
               [u, v, du, dv] from the bottom left, its size and its center's offset in world units (100 pixels each)],
   "aura", "shine": the prefab's two particle systems (src/live/particles.ts's SystemJson), placed about the heart}
"""

from __future__ import annotations

import json
import os
import struct

import UnityPy
from PIL import Image

from build_live_index import DATA
from card_details import ROOT
from export_live_effects import Prefab, r6, system
from export_stage_background import additive
from glb_webp_textures import save_webp

OUT = ROOT / "public" / "assets" / "live" / "idol-stage" / "heart"
CLIENT = DATA / ".inspect-tmp" / "llll-alfa" / "apkdata" / "assets" / "bin" / "Data" / "data.unity3d"
# sharedassets5.assets: QuestLiveHeartObject's _heartSpriteArray, smallest first, and the prefab's own script. The ids are
# the scene's (QuestLive.unity, HeartController/QuestLiveHeart and _baseHeartObject).
SPRITES = (144, 234, 223, 219, 114)
PREFAB = 423

if __name__ == "__main__":
    env = UnityPy.load(str(CLIENT))
    files = next(iter(env.files.values())).files
    own = files["sharedassets5.assets"]
    OUT.mkdir(parents=True, exist_ok=True)
    sprites, images = [], []
    for p in SPRITES:
        s = own.objects[p].read()
        assert s.m_Name.startswith("ef_voltage_heart_") and s.m_Pivot.x == s.m_Pivot.y == 0.5, s.m_Name
        im, ppu, at = s.image, s.m_PixelsToUnits, s.m_RD.textureRectOffset
        images.append(im)
        sprites.append({"size": [r6(im.width / ppu), r6(im.height / ppu)],
                        "offset": [r6((at.x + im.width / 2 - s.m_Rect.width / 2) / ppu), r6((at.y + im.height / 2 - s.m_Rect.height / 2) / ppu)]})

    # side by side, 2 clear pixels round each
    sheet = Image.new("RGBA", (sum(i.width + 4 for i in images), max(i.height for i in images) + 4))
    x = 2
    for im, sp in zip(images, sprites):
        sheet.paste(im, (x, 2))
        sp["uv"] = [r6(x / sheet.width), r6(1 - (2 + im.height) / sheet.height), r6(im.width / sheet.width), r6(im.height / sheet.height)]
        x += im.width + 4
    save_webp(sheet, OUT / "sprites.webp")

    class Only:
        objects = [o for o in own.objects.values() if o.type.name in ("GameObject", "Transform", "ParticleSystem", "ParticleSystemRenderer")]

    pf, textures, out = Prefab(Only), {}, {"sprites": sprites}
    root = struct.unpack_from("<q", own.objects[PREFAB].get_raw_data(), 4)[0]
    for go in pf.go:
        c = pf.components(go)
        ps, ren, tp = c.get("ParticleSystem"), c.get("ParticleSystemRenderer"), pf.go_tr.get(go)
        if ps is None or pf.gid(pf.chain(tp)[-1]) != root or not ren.read_typetree()["m_Enabled"]:
            continue
        name = pf.tt[go]["m_Name"]
        key = {"vol05_fx_con01_heart03_aura": "aura", "vol05_fx_con01_heart03_shine01": "shine"}[name]
        s = system(pf, tp, ps, ren, [[0.0, None]], {}, {}, pf.by_pid)
        s["material"] = additive(ren, textures)
        rt = ren.read_typetree()
        s["unported"] = [u for u in s.get("unported", []) if u != "opaque surface"]
        s["sorting"] = [rt["m_SortingOrder"], r6(rt["m_SortingFudge"])]
        print(key, {k: s[k] for k in ("duration", "looping", "prewarm", "sim", "scaling", "scale", "life", "speed", "size", "color", "emission", "shape", "unported")})
        out[key] = s
    for name, t in textures.items():
        save_webp(t.image, OUT / f"{name}.webp")
    (OUT / "heart.json").write_text(json.dumps(out, separators=(",", ":")))
    print(sprites, [f"{p.name} {p.stat().st_size}" for p in sorted(OUT.iterdir())])
