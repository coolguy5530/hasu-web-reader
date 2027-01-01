/**
 * Costume textures' top mip level, after the first frame (#196). `<id>_astc_lo.glb` (scripts/export_astc_split.py)
 * is `<id>_astc.glb` with every multi-level texture starting at level 1, about 40% of its download; level 0 of each is
 * in `<id>_astc_mip0.glb`, which `upgradeDeferredMip0` fetches and puts back, ending with the same textures as
 * `<id>_astc.glb`. Until then the members show their half-size mips (docs/choreo-viewer-performance.md, "Smaller,
 * faster assets"). On a slow connection (slowLink.ts) the viewers take `<id>_astc_lo256.glb` instead, its textures cut
 * to 256 px (about 31% of the download), whose left-out levels come the same way in `<id>_astc_top256.glb`. Both viewers
 * load a lo GLB first where it exists (loGlbUrls), then `<id>_astc.glb`, then `<id>.glb`.
 */
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { samplerCopiesOf } from "./gameToonMaterial";
import { materialTextures, objectMaterials } from "./perfInfo";
import { slowConnection } from "./slowLink";
import { storedCopy } from "../assetCache";
import { notInBucket } from "../assetPaths";
import { FROM_DOWNLOAD } from "../downloads/format";

/**
 * A costume's ASTC GLB URL -> its lo GLB's (same directory, so the same ?v=); with `slow`, the one cut down to 256 px
 * for slow connections (`<id>_astc_lo256.glb`, export_astc_split.py), whose top levels come in one file the same way.
 */
export const loAstcGlbUrl = (astcUrl: string, slow = false) =>
  astcUrl.replace(/_astc\.glb(\?|$)/, `${slow ? "_astc_lo256" : "_astc_lo"}.glb$1`);

/**
 * The lo GLBs to try for a costume's ASTC GLB, in order: the one the site kept a copy of (assetCache.ts), else on a slow
 * connection (slowLink.ts) the 256 px one, falling back to the half-size one (a costume exported before it); else the
 * half-size one.
 */
export function loGlbUrls(astcUrl: string): string[] {
  const half = loAstcGlbUrl(astcUrl), small = loAstcGlbUrl(astcUrl, true);
  // one pick per costume for the page: the reader loads a copy per character, and a pick that changed between them
  // (the connection measured since) would download the costume twice
  let pick = picked.get(astcUrl);
  if (!pick) {
    pick = storedCopy(small) ? [small, half] : storedCopy(half) ? [half] : slowConnection() ? [small, half] : [half];
    picked.set(astcUrl, pick);
  }
  // without the ones that aren't there (the bucket's list, a model with nothing to split: notInBucket; or a failed load:
  // noLoGlb), or whose top levels aren't (it would stay at 256 px)
  return pick.filter((u) => !notInBucket(u) && !missingLo.has(u) && !noTopLevels.has(u));
}
/** The lo GLBs picked per costume (loGlbUrls). */
const picked = new Map<string, string[]>();
/** Lo GLBs that aren't there (a 404) or failed to load: not asked for again. */
const missingLo = new Set<string>();
/** A lo GLB from loGlbUrls didn't load (the viewer goes on to the next URL): leave it out from now on. */
export const noLoGlb = (url: string) => void missingLo.add(url);
/** Whether `url` is one of a costume's lo GLBs (either pair), for the viewers' quiet 404s. */
export const isLoGlbUrl = (url: string) => /_astc_lo(256)?\.glb(\?|$)/.test(url);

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
  /** with more than one level left out (the 256 px lo GLB): each level's buffer view, largest first */
  bufferViews?: number[];
  width: number;
  height: number;
}

type Gltf = { scene: THREE.Object3D; parser: any; userData: Record<string, any> };

/** What upgradeDeferredMip0 reads of a loaded GLB. */
export type UpgradableGltf = Gltf;

/**
 * A loaded GLB cut down to what upgradeDeferredMip0 reads (its JSON, its scene, the textures it loaded), so a queue of
 * them doesn't hold each GLB's binary and the parser's copies of it until its turn. Call it once its textures are loaded.
 */
export function upgradable(gltf: Gltf): UpgradableGltf {
  const textures = new Map<string, Promise<unknown>>();
  (gltf.parser.json.textures ?? []).forEach((_: unknown, i: number) => {
    const p = gltf.parser.cache.get(`texture:${i}`);
    if (p) textures.set(`texture:${i}`, p);
  });
  return { scene: gltf.scene, userData: gltf.userData, parser: { json: gltf.parser.json, cache: { get: (k: string) => textures.get(k) } } };
}

/** Whether a loaded GLB is a lo GLB whose top levels come after. */
export function hasDeferredMip0(gltf: Gltf): boolean {
  return !!gltf.parser?.json?.scenes?.[0]?.extras?.deferredMip0?.uri;
}

/** The next animation frame, or 100 ms on where a hidden tab runs none */
const nextFrame = () =>
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => resolve());
    setTimeout(resolve, 100);
  });

/** Level 0 that isn't there (404): not asked for again. */
export class NoMip0 extends Error {}

/** Lo GLBs whose top-levels file is missing (a 404): the costume's next loads take another (loGlbUrls). */
const noTopLevels = new Set<string>();

/** Upgrades running (their download or their uploads), on screen or not: story_capture.mjs waits for none. */
let running = 0;
export const mip0Pending = () => running;
(window as unknown as { __topMips?: { pending: () => number } }).__topMips = { pending: mip0Pending };

/**
 * Fetch `gltf`'s level 0 (`url`: the URL the lo GLB was loaded from) and put it back in its textures: each of the GLB's
 * textures, the copies made of it with other sampler states (gameToonMaterial, wherever their materials are) and any
 * other copy on a mesh under its scene is disposed (three frees its GPU
 * texture), given the full level chain in a new Source, and uploaded again where it's next drawn; one texture per
 * animation frame, so the uploads spread out. Nothing is done once `alive` says the model is gone (it was freed while
 * level 0 downloaded), and a freed texture is never drawn, so never uploaded again. Once per GLB; a network failure
 * leaves the half-size levels and lets a later call try again, a missing file (404) doesn't. `signal` aborts the download
 * (the model was freed: skipping around doesn't leave them downloading); an aborted one can be asked for again.
 */
export function upgradeDeferredMip0(
  gltf: Gltf,
  url: string,
  { alive = () => true, signal }: { alive?: () => boolean; signal?: AbortSignal } = {}
): Promise<void> {
  const info = gltf.parser?.json?.scenes?.[0]?.extras?.deferredMip0;
  if (!info?.uri) return Promise.resolve();
  const memo = gltf.userData.__mip0 as Promise<void> | undefined;
  if (memo) return memo;
  const p = (async () => {
    if (!alive() || signal?.aborted) return;
    running++;
    try {
      await upgrade();
    } finally {
      running--;
    }
  })();
  // (a declaration: hoisted above its use in p)
  async function upgrade() {
    const res = await fetch(sibling(url, info.uri), { signal });
    if (res.status === 404) {
      // offline, the worker answers a file a download left out with a 404 of its own (sw/sw.ts): a Standard download keeps
      // the 256 px GLB without its top levels (src/downloads/settings.ts), and it's still the one to load
      if (!res.headers.has(FROM_DOWNLOAD)) noTopLevels.add(url);
      throw new NoMip0(`404 ${info.uri}`);
    }
    if (!res.ok) throw new Error(`${res.status} ${info.uri}`);
    let top: any = await new GLTFLoader().parseAsync(await res.arrayBuffer(), "");
    const entries: Mip0Entry[] = top.parser.json.extras?.mip0 ?? [];
    // each texture's level 0 out of the container, then the container let go (its binary and the parser's copies)
    // (each entry's left-out levels, largest first)
    const level0s = await Promise.all(
      entries.map((e) =>
        Promise.all((e.bufferViews ?? [e.bufferView]).map(async (v) => new Uint8Array((await top.parser.getDependency("bufferView", v)) as ArrayBuffer)))
      )
    );
    top = null;
    const json = gltf.parser.json;
    // the textures on the GLB's meshes, by their data (material clones copy a texture and keep its Source)
    const bySource = new Map<THREE.TextureSource<unknown>, Set<THREE.Texture>>();
    gltf.scene.traverse((o) =>
      objectMaterials(o).forEach((m) =>
        materialTextures(m).forEach((t) => {
          let set = bySource.get(t.source);
          if (!set) bySource.set(t.source, (set = new Set()));
          set.add(t);
        })
      )
    );
    for (const [k, e] of entries.entries()) {
      // every texture of this image (the GLB's textures using it, their sampler copies, copies on its meshes), still at
      // its lower levels, gets the one full chain
      const owns: THREE.CompressedTexture[] = [];
      for (const [i, t] of (json.textures ?? []).entries()) {
        if ((t.extensions?.KHR_texture_basisu?.source ?? t.source) !== e.image) continue;
        const own = (await gltf.parser.cache.get(`texture:${i}`)?.catch(() => null)) as THREE.CompressedTexture | null;
        if (own?.isCompressedTexture && own.mipmaps?.length) owns.push(own);
      }
      const lower = owns.find((t) => t.mipmaps![0].width < e.width)?.mipmaps;
      if (!lower) continue; // (not split, or done)
      if (!alive()) return;
      const all = new Set<THREE.Texture>();
      for (const own of owns) [own, ...samplerCopiesOf(own), ...(bySource.get(own.source) ?? [])].forEach((t) => all.add(t));
      const left = level0s[k].map((data, l) => ({ data, width: Math.max(1, e.width >> l), height: Math.max(1, e.height >> l) }));
      const mipmaps = [...left, ...lower] as THREE.CompressedTexture["mipmaps"];
      const source = new THREE.TextureSource({ width: e.width, height: e.height });
      // for copies made elsewhere of these textures (catchUpDeferredMip0)
      const replaced: Map<THREE.TextureSource<unknown>, Replacement> = (gltf.userData.__mip0Replaced ??= new Map());
      for (const own of owns) if (own.mipmaps![0].width < e.width) replaced.set(own.source, { source, mipmaps });
      for (const t of all as Set<THREE.CompressedTexture>) {
        if (t.mipmaps?.[0]?.width === e.width) continue;
        t.dispose();
        t.source = source;
        t.mipmaps = mipmaps;
        t.needsUpdate = true;
      }
      await nextFrame();
    }
  }
  gltf.userData.__mip0 = p;
  p.catch((e) => {
    const aborted = signal?.aborted;
    if (!aborted) console.warn(`[costume] level 0 for ${url} failed; keeping the half-size textures`, e);
    if (!(e instanceof NoMip0) && gltf.userData.__mip0 === p) delete gltf.userData.__mip0;
  });
  return p;
}

type Replacement = { source: THREE.CompressedTexture["source"]; mipmaps: THREE.CompressedTexture["mipmaps"] };

/**
 * Give the copies of a GLB's textures that upgradeDeferredMip0 didn't reach (they're on meshes outside the GLB's scene:
 * a story prop's clones, whose materials copy its textures, made before or while it ran) the full level chains it put
 * in the GLB's own textures, one texture per animation frame. Call once the upgrade has resolved.
 */
export async function catchUpDeferredMip0(
  gltf: { userData: Record<string, any> },
  scene: THREE.Object3D,
  alive: () => boolean = () => true
): Promise<void> {
  const replaced = gltf.userData.__mip0Replaced as Map<THREE.TextureSource<unknown>, Replacement> | undefined;
  if (!replaced?.size) return;
  const stale = new Set<THREE.CompressedTexture>();
  scene.traverse((o) =>
    objectMaterials(o).forEach((m) =>
      materialTextures(m).forEach((t) => replaced.has(t.source) && stale.add(t as THREE.CompressedTexture))
    )
  );
  for (const t of stale) {
    const r = replaced.get(t.source);
    if (!r || !alive()) return;
    t.dispose();
    t.source = r.source;
    t.mipmaps = r.mipmaps;
    t.needsUpdate = true;
    await nextFrame();
  }
}
