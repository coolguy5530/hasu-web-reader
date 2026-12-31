"""The client's built-in School Idol Stage scenes (level5 QuestLive, level6 QuestLiveResult), with their scripts' fields.

The scripts' layouts aren't in the files: UnityPy's TypeTreeGenerator reads them out of the client's code, so run with
`uv run --group data --with TypeTreeGeneratorAPI`. Shared by scripts/export_stage_*.py; docs/school-idol-stage.md.
"""

from __future__ import annotations

import hashlib
import json
import os
import struct

import UnityPy
from PIL import Image
from UnityPy.helpers.TypeTreeGenerator import TypeTreeGenerator
from UnityPy.helpers.TypeTreeNode import TypeTreeNode

from build_live_index import DATA
from glb_webp_textures import save_webp

APK = DATA / ".inspect-tmp" / "llll-alfa"


class Generator(TypeTreeGenerator):
    """For an IL2CPP game it wants bare assembly names, and only its JSON route works."""

    def get_nodes(self, assembly, fullname):
        return [TypeTreeNode(n["m_Level"], n["m_Type"], n["m_Name"], 0, 0, m_MetaFlag=n["m_MetaFlag"])
                for n in json.loads(self.get_nodes_as_json(assembly.removesuffix(".dll"), fullname))]


class Scene:
    def __init__(self, level: str = "level5"):
        self.env = UnityPy.load(str(APK / "apkdata" / "assets" / "bin" / "Data" / "data.unity3d"))
        gen = Generator("2022.3.62f2")
        gen.load_il2cpp((DATA / "data-inspect" / "client-dump-5.1.0" / "libil2cpp.so").read_bytes(),
                        (APK / "re" / "assets" / "bin" / "Data" / "Managed" / "Metadata" / "global-metadata.dat").read_bytes())
        self.env.typetree_generator = self.gen = gen
        self.files = next(iter(self.env.files.values())).files
        self.main = self.files[level]
        self.scripts = {p: o.read() for p, o in self.files["globalgamemanagers.assets"].objects.items() if o.type.name == "MonoScript"}
        self._tree: dict[tuple[str, int], dict] = {}

    def script(self, o):
        """A MonoBehaviour's MonoScript."""
        return self.scripts.get(struct.unpack_from("<q", o.get_raw_data(), 20)[0])

    def cls(self, o) -> str:
        if o.type.name != "MonoBehaviour":
            return o.type.name
        m = self.script(o)
        return m.m_ClassName if m else "?"

    def tree(self, o) -> dict:
        key = (o.assets_file.name, o.path_id)
        if key not in self._tree:
            if o.type.name == "MonoBehaviour":
                m = self.script(o)
                ns = f"{m.m_Namespace}." if m.m_Namespace else ""
                self._tree[key] = o.read_typetree(nodes=self.gen.get_nodes(m.m_AssemblyName, ns + m.m_ClassName))
            else:
                self._tree[key] = o.read_typetree()
        return self._tree[key]

    def deref(self, p: dict, af):
        if not p or not p["m_PathID"]:
            return None
        if p["m_FileID"]:
            f = self.files.get(os.path.basename(af.externals[p["m_FileID"] - 1].path))
            return f.objects.get(p["m_PathID"]) if f else None
        return af.objects.get(p["m_PathID"])

    @staticmethod
    def game_object(o) -> int:
        if o.type.name == "GameObject":
            return o.path_id
        return struct.unpack_from("<q", o.get_raw_data(), 4)[0]


PAGE = 2048


def r6(x) -> float:
    return round(float(x), 6)


class Sheet:
    """Sprites packed on pages. A sprite is {"pg", "xy": [x, y, w, h] in the page from the top left, "full": [w, h], "off": [x, y] of
    the packed part from the full picture's bottom left, "b": border [l, b, r, t], "ppu", "pv": pivot}."""

    def __init__(self):
        self.sprites: dict[str, dict] = {}
        self.images: dict[str, Image.Image] = {}
        self.same: dict[str, str] = {}  # what a picture looks like -> the first one with it
        self.key: dict[tuple, str] = {}

    def add(self, o, name: str | None = None) -> str | None:
        if o is None:
            return None
        key = (id(o.assets_file), o.path_id, name)
        if key in self.key:
            return self.key[key]
        sp = o.read()
        name = name or sp.m_Name
        while name in self.sprites:
            name += "+"
        im = sp.image.convert("RGBA")
        at, rect = sp.m_RD.textureRectOffset, sp.m_Rect
        self.key[key] = name
        self.images[name] = im
        self.sprites[name] = {"full": [r6(rect.width), r6(rect.height)], "off": [r6(at.x), r6(at.y)],
                              "b": [r6(v) for v in (sp.m_Border.x, sp.m_Border.y, sp.m_Border.z, sp.m_Border.w)],
                              "ppu": r6(sp.m_PixelsToUnits), "pv": [r6(sp.m_Pivot.x), r6(sp.m_Pivot.y)]}
        return name

    def pack(self, out, name: str) -> list[list]:
        """Writes <name>-<n>.webp; [name, width, height] of each page."""
        pages: list[Image.Image] = []
        shelves: list[list[int]] = []  # page, y, height, x
        for k in sorted(self.images, key=lambda k: (-self.images[k].height, -self.images[k].width)):
            im = self.images[k]
            look = hashlib.sha1(im.tobytes() + str(im.size).encode()).hexdigest()
            if look in self.same:
                self.sprites[k] |= {f: self.sprites[self.same[look]][f] for f in ("pg", "xy")}
                continue
            self.same[look] = k
            w, h = im.width + 2, im.height + 2
            if w > PAGE or h > PAGE:
                raise SystemExit(f"{k}: {im.size} doesn't fit a page")
            for sh in shelves:
                if sh[2] >= h and sh[3] + w <= PAGE:
                    break
            else:
                y = {p: max((s[1] + s[2] for s in shelves if s[0] == p), default=0) for p in range(len(pages))}
                p = next((p for p, v in y.items() if v + h <= PAGE), None)
                if p is None:
                    p = len(pages)
                    pages.append(Image.new("RGBA", (PAGE, PAGE)))
                    y[p] = 0
                sh = [p, y[p], h, 0]
                shelves.append(sh)
            # a pixel of the edge all round, so nothing bleeds in when it's drawn smaller
            ring = Image.new("RGBA", (w, h))
            for dx, dy in ((0, 0), (2, 0), (0, 2), (2, 2), (1, 0), (0, 1), (2, 1), (1, 2), (1, 1)):
                ring.paste(im, (dx, dy))
            pages[sh[0]].paste(ring, (sh[3], sh[1]))
            self.sprites[k] |= {"pg": sh[0], "xy": [sh[3] + 1, sh[1] + 1, im.width, im.height]}
            sh[3] += w
        done = []
        for i, page in enumerate(pages):
            used = max(s[1] + s[2] for s in shelves if s[0] == i)
            page = page.crop((0, 0, PAGE, min(PAGE, (used + 3) // 4 * 4)))
            save_webp(page, out / f"{name}-{i}.webp")
            done.append([f"{name}-{i}", page.width, page.height])
        return done


def digit_sheet(scene, sheet: Sheet, digits: dict, o, warn=print) -> str | None:
    """A TextMeshPro sprite asset, the pictures a number is written with, into `digits`: {"chars": [{"name", "sp", "k": scale, "m":
    [width, height, bearing x, bearing y, advance]}]}."""
    if o is None:
        return None
    t = scene.tree(o)
    name = t["m_Name"]
    if name not in digits:
        digits[name] = {}
        glyphs = {g["m_Index"]: g for g in t["m_SpriteGlyphTable"]}
        if t["m_FaceInfo"]["m_PointSize"]:
            warn(f"{name}: a sprite asset with its own point size")
        chars = []
        for c in t["m_SpriteCharacterTable"]:
            g = glyphs[c["m_GlyphIndex"]]
            m = g["m_Metrics"]
            chars.append({"name": c["m_Name"], "sp": sheet.add(scene.deref(g["sprite"], o.assets_file)), "k": r6(c["m_Scale"] * g["m_Scale"]),
                          "m": [r6(m[k]) for k in ("m_Width", "m_Height", "m_HorizontalBearingX", "m_HorizontalBearingY", "m_HorizontalAdvance")]})
        digits[name] = {"chars": chars}
    return name
