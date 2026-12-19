/**
 * Costume textures' top mip level, after the first frame (#196). `<id>_astc_lo.glb` (scripts/export_astc_split.py)
 * is `<id>_astc.glb` with every multi-level texture starting at level 1, about 40% of its download; level 0 of each is
 * in `<id>_astc_mip0.glb`, which `upgradeDeferredMip0` fetches and puts back, ending with the same textures as
 * `<id>_astc.glb`. Until then the members show their half-size mips (docs/choreo-viewer-performance.md, "Smaller,
 * faster assets"). Both viewers load the lo GLB first where it exists, then `<id>_astc.glb`, then `<id>.glb`.
 */
import * as THREE from "three";
import { materialTextures, objectMaterials } from "./perfInfo";

/** A costume's ASTC GLB URL -> its lo GLB's (same directory, so the same ?v=). */
export const loAstcGlbUrl = (astcUrl: string) => astcUrl.replace(/_astc\.glb(\?|$)/, "_astc_lo.glb$1");

/** A file next to `url`, keeping its query (the directory's ?v=). */
const sibling = (url: string, name: string) => {
  const q = url.indexOf("?");
  const path = q < 0 ? url : url.slice(0, q);
  return path.slice(0, path.lastIndexOf("/") + 1) + name + (q < 0 ? "" : url.slice(q));
};

interface Mip0Entry {
  /** the lo GLB's image index */
  image: number;
  /** the mip0 GLB's buffer view with its level-0 blocks */
  bufferView: number;
  width: number;
  height: number;
}

type Gltf = { scene: THREE.Object3D; parser: any; userData: Record<string, unknown> };

/** Whether a loaded GLB is a lo GLB whose top levels come after. */
export function hasDeferredMip0(gltf: Gltf): boolean {
  return !!gltf.parser?.json?.scenes?.[0]?.extras?.deferredMip0?.uri;
}

/** The mip0 GLB's entries and its binary chunk. */
function parseMip0Glb(buf: ArrayBuffer): { entries: Mip0Entry[]; views: { byteOffset?: number; byteLength: number }[]; bin: Uint8Array } {
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error("not a GLB"); // "glTF"
  const jsonLen = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, jsonLen)));
  const binAt = 20 + jsonLen;
  const bin = new Uint8Array(buf, binAt + 8, dv.getUint32(binAt, true));
  return { entries: json.extras?.mip0 ?? [], views: json.bufferViews ?? [], bin };
}

/**
 * Fetch `gltf`'s level 0 (`url`: the URL the lo GLB was loaded from) and put it back in its textures: each texture that
 * shares one's data (the GLB's own, and copies in the materials under `gltf.scene` and `roots`) is disposed (three frees
 * its GPU texture), given the full level chain in a new Source, and uploaded again where it's next drawn (or by
 * `init`). Once per GLB; a failure leaves the half-size levels and lets a later call try again.
 */
export function upgradeDeferredMip0(
  gltf: Gltf,
  url: string,
  { roots = [], init }: { roots?: Iterable<THREE.Object3D>; init?: (tex: THREE.Texture) => void } = {}
): Promise<void> {
  const info = gltf.parser?.json?.scenes?.[0]?.extras?.deferredMip0;
  if (!info?.uri) return Promise.resolve();
  const memo = gltf.userData.__mip0 as Promise<void> | undefined;
  if (memo) return memo;
  const p = (async () => {
    const res = await fetch(sibling(url, info.uri));
    if (!res.ok) throw new Error(`${res.status} ${info.uri}`);
    const { entries, views, bin } = parseMip0Glb(await res.arrayBuffer());
    const json = gltf.parser.json;
    // every texture under the GLB's scene and `roots`, by its Source (material copies share their original's)
    const bySource = new Map<THREE.Source, Set<THREE.Texture>>();
    const add = (t: THREE.Texture) => {
      let s = bySource.get(t.source);
      if (!s) bySource.set(t.source, (s = new Set()));
      s.add(t);
    };
    for (const root of [gltf.scene, ...roots]) {
      root.traverse((o) => objectMaterials(o).forEach((m) => materialTextures(m).forEach(add)));
    }
    for (const e of entries) {
      const v = views[e.bufferView];
      const level0 = bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
      const textureIndices = (json.textures ?? []).flatMap((t: any, i: number) =>
        (t.extensions?.KHR_texture_basisu?.source ?? t.source) === e.image ? [i] : []
      );
      for (const i of textureIndices) {
        const own = (await gltf.parser.cache.get(`texture:${i}`)?.catch(() => null)) as THREE.CompressedTexture | null;
        const lower = own?.isCompressedTexture ? own.mipmaps : undefined;
        if (!own || !lower?.length || lower[0].width >= e.width) continue; // (not split, or done)
        const mipmaps = [{ data: level0, width: e.width, height: e.height }, ...lower] as THREE.CompressedTexture["mipmaps"];
        const source = new THREE.Source({ width: e.width, height: e.height });
        const textures = bySource.get(own.source) ?? new Set();
        textures.add(own);
        for (const t of textures as Set<THREE.CompressedTexture>) {
          t.dispose();
          t.source = source;
          t.mipmaps = mipmaps;
          t.needsUpdate = true;
          init?.(t);
        }
      }
    }
  })();
  gltf.userData.__mip0 = p;
  p.catch((e) => {
    console.warn(`[costume] level 0 for ${url} failed; keeping the half-size textures`, e);
    if (gltf.userData.__mip0 === p) delete gltf.userData.__mip0;
  });
  return p;
}
