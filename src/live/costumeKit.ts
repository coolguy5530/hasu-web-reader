/**
 * Costume models for the choreo viewer and the character viewer: a worn key's model (an outfit, or "outfit+head"
 * with another costume's head and hair grafted on) with the game's toon looks, its face rig, sub-bones and cloth,
 * loaded from 3d/costume/ (scripts/export_costume.py, the story reader's export too), live/face/ and live/cloth/. LiveStage
 * builds its members' rigs with it; the character viewer (src/characters/) builds models without a live.
 */
import * as THREE from "three";
import type { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import { bindObjectSpace, objectSpaceOf, toonGlobals } from "../engine/gameToonMaterial";
import { hasDeferredMip0, isLoGlbUrl, loGlbUrls, noLoGlb, NoMip0, upgradable, upgradeDeferredMip0, type UpgradableGltf } from "../engine/deferredMip0";
import { RETRY_MS } from "./chunkCache";
import type { AvatarJson } from "./humanoid";
import type { FaceJson } from "./face";
import { hasUnityMaterials, prepareLiveCostume, type GameCostume, type MemberMaterialSlot } from "./memberToon";
import { createFaceBonesCopier, type FaceBonePairs } from "../engine/faceBonesCopier";
import { graftBodyScale, graftHead, inSubtree, isFaceRoot, isHairMesh, sanitizedPairs, scaleGraftedBody, type HeadGraft } from "../engine/headGraft";
import { assetUrl } from "../remoteAssets";
import {
  buildCostumePathResolver, createCostumeCloth, fetchCostumeClothJson, tagGltfOrigNames, type CostumeCloth, type CostumeClothJson, type CostumeClothOptions,
} from "../engine/cloth";
import { AvatarGobos } from "./avatarGobos";
import { MEMBER_COLORS } from "./memberColors";
import { TextureCapper } from "./textureCap";
import { materialTextures } from "../engine/perfInfo";
import { characterOf, faceOf, outfitOf } from "./wardrobe";


/** A worn key's model as CostumeKit.buildModel assembles it. */
export interface BuiltModel {
  model: THREE.Object3D;
  astc: boolean;
  looks: LookMesh[];
  slots: MemberMaterialSlot[];
  copyFaceBones: (() => void) | null;
  /** The FaceBonesCopier pairs copyFaceBones was made from (a clone makes its own copier from them). */
  facePairs: FaceBonePairs | null;
  /** The costume whose face it shows: the grafted head's, or the outfit's. */
  faceCostume: string;
  face: FaceJson | null;
  cloth: CostumeCloth | null;
  /** How much the outfit body is scaled to the grafted head's height (bodyScale; 1 without a graft). */
  bodyScale: number;
}

/** A worn key's model for the costume picker's preview (LiveStage.previewModel), outside the stage's scene. */
export interface PreviewModel {
  model: THREE.Object3D;
  face: FaceJson | null;
  copyFaceBones: (() => void) | null;
  faceCostume: string;
  /**
   * Her drawn meshes with the exported glTF materials they take their cut-out from (texture alpha, alpha test), for
   * a flat silhouette that keeps hair tips and lace their shape (none for the outline passes: drawn solid).
   */
  cutouts: { mesh: THREE.Mesh; src: THREE.Material[]; array: boolean }[];
  /** Release what only the preview uses (a clone of a stage rig shares the rest with it). */
  free: () => void;
  /** The game's SubBoneController for the story motions it plays (the stream's helper bones aren't there). */
  subBones: (() => void) | null;
  /** Her face each frame, where `face` is null: the story reader's EmotionHandler (smile, blinks). */
  animateFace?: (dt: number) => void;
}

/** Both material sets of a mesh (costume / plain colour), switched by CostumeKit.applyLook. */
export interface LookMesh {
  mesh: THREE.Mesh;
  array: boolean;
  costume: THREE.Material[];
  plain: THREE.Material[];
  /** The exported glTF materials the look takes its cut-out from (texture alpha, alpha test). */
  exported: THREE.Material[];
  /** The game's Outline pass (memberToon.ts), drawn only with the costume look. */
  outline: THREE.Mesh | null;
  /** Whether the look draws its outline (setLook); prepareView may still drop it per view (cullMembers). */
  outlineOn?: boolean;
  /** Draw order among the member's meshes (the game's render queue; 0 for MeshToon looks). */
  order: number;
  /** The game material's per-draw object-space binding, detached while the plain look is on. */
  objectSpace: THREE.Object3D["onBeforeRender"] | null;
}

export type MaterialSlot = THREE.Material | THREE.Material[] | null | undefined;

export const materialList = (mat: MaterialSlot): THREE.Material[] => (Array.isArray(mat) ? mat : mat ? [mat] : []);

/**
 * The face copier for a costume, or null. Only with its spine pair: the face rig is beside the body, as the
 * prefab has it, and nothing else would bring it to the body.
 */
export function liveFaceCopier(model: THREE.Object3D): { copy: () => void; pairs: FaceBonePairs } | null {
  // the ones export_costume.py records from the prefab's FaceBonesCopier (e.g. Kah_LEye on KahDeA_LEye; all 475
  // costumes have them, spine included)
  const pairs = sanitizedPairs(model);
  const spine = pairs.spine03;
  if (!spine || !model.getObjectByName(spine[0]) || !model.getObjectByName(spine[1])) return null;
  const copy = createFaceBonesCopier(model, pairs);
  return copy ? { copy, pairs } : null;
}

/** The looks' meshes and outlines with the glTF materials they cut out by (PreviewModel.cutouts). */
export function cutoutsOf(looks: LookMesh[]): PreviewModel["cutouts"] {
  return looks.flatMap((l) => [
    { mesh: l.mesh, src: l.exported, array: l.array },
    ...(l.outline ? [{ mesh: l.outline, src: [], array: false }] : []),
  ]);
}

/** A costume GLB as loaded: its scene with the game's materials (or null: MeshToon looks), and whether it's the ASTC one. */
type LoadedGlb = { model: THREE.Object3D; game: GameCostume | null; astc: boolean };

/**
 * A costume GLB loaded once for every model made from it (`share`): kept at rest and never drawn, each model being a
 * copy of it (copyOf) with the GLB's geometry and textures. `users` counts the models holding one; the last one
 * freed frees it.
 */
interface SharedGlb {
  costume: string;
  loading: Promise<LoadedGlb | null>;
  loaded: LoadedGlb | null;
  users: number;
  freed: boolean;
}

/** A material of a model's own (copyOf), with the same textures (nothing uploaded again) and the shared light globals. */
function copyMaterial<M extends THREE.Material>(m: M): M {
  const c = m.clone() as M;
  const from = (m as unknown as THREE.ShaderMaterial).uniforms;
  const to = (c as unknown as THREE.ShaderMaterial).uniforms;
  if (from) {
    for (const k in from) {
      if (toonGlobals[k] && from[k] === toonGlobals[k]) to[k] = toonGlobals[k];
      else if ((from[k].value as THREE.Texture | null)?.isTexture) to[k].value = from[k].value;
    }
  }
  return c;
}

const UNLIT = /^(Face|Eye|Brow|EyeHi|EyeShadow|EyeLens)/i;
const HIDDEN_MESHES = /^(EyeLens|EyeShadow)$/;

export class CostumeKit {
  /** The plain look's two-step toon ramp, shared by every costume. */
  readonly gradient: THREE.DataTexture;
  /**
   * Load costumes' ASTC versions (<id>_astc.glb: the game's own compressed textures, ~22 MB of GPU memory
   * per costume instead of 100-200 MB decoded) where the GPU has ASTC: iPhones, Android, Apple Silicon.
   * Elsewhere, or for a costume without one, <id>.glb.
   */
  useAstc: boolean;
  private capper: TextureCapper | null = null;
  /** Costume GLBs and avatars: the story reader's folder (one export for both viewers, #121). */
  private readonly costumeBase = assetUrl("/assets/3d/costume");
  private disposed = false;
  /** Avatar, face and cloth JSONs per costume (small; shared by every model that wears or performs in it). */
  private avatars = new Map<string, Promise<AvatarJson>>();
  private faceJsons = new Map<string, Promise<FaceJson | null>>();
  private clothJsons = new Map<string, Promise<CostumeClothJson | null>>();

  /**
   * `loader` has the KTX2 loader for the ASTC costumes; `textureCap` is the largest texture side (0 = as exported);
   * `stillUsed` lists what freeParts must keep: the drawn scene, other models and their looks.
   */
  constructor(
    private renderer: THREE.WebGLRenderer,
    private loader: GLTFLoader,
    private assetBase: string,
    private opts: {
      textureCap: number;
      stillUsed: () => { roots: Iterable<THREE.Object3D>; looks: Iterable<LookMesh> };
      /** A costume's avatar JSON arrived. */
      onAvatar?: (costume: string, av: AvatarJson) => void;
      /** A costume's face JSON was looked up: null without one, undefined when the fetch failed (asked again later). */
      onFace?: (costume: string, face: FaceJson | null | undefined) => void;
      /** A lo GLB's textures got their top mip level (drainTopMips): its scene's GPU textures are the full chain now. */
      onTopMip?: (scene: THREE.Object3D) => void;
      /** The loaded GLBs' scenes drawn now (models and their grafted heads' donors): their top mip levels come first. */
      worn?: () => Set<THREE.Object3D>;
      /**
       * Models wearing the same costume share its GLB's geometry and textures (SharedGlb; the character viewer's
       * members, #387): each is a copy with its own skeleton, materials and cloth. scenesOf gives the shared scenes.
       */
      share?: boolean;
    },
  ) {
    this.useAstc = renderer.extensions.has("WEBGL_compressed_texture_astc");
    const g = new Uint8Array([90, 90, 90, 255, 255, 255, 255, 255]);
    this.gradient = new THREE.DataTexture(g, 2, 1, THREE.RGBAFormat);
    this.gradient.magFilter = THREE.NearestFilter;
    this.gradient.minFilter = THREE.NearestFilter;
    this.gradient.needsUpdate = true;
  }

  dispose() {
    this.disposed = true;
    this.capper?.dispose();
  }

  /** The avatar JSON of a costume (fetched once). */
  avatar(costume: string): Promise<AvatarJson> {
    let p = this.avatars.get(costume);
    if (!p) {
      p = fetch(`${this.costumeBase}/${costume}/${costume}_avatar.json`).then((r) => {
        if (!r.ok) throw new Error(`avatar ${r.status}`);
        return r.json() as Promise<AvatarJson>;
      });
      p.then(
        (av) => this.opts.onAvatar?.(costume, av),
        () => setTimeout(() => this.avatars.delete(costume), RETRY_MS), // retried later, not on every frame
      );
      this.avatars.set(costume, p);
    }
    return p;
  }

  /** The face JSON of a costume, or null without one (fetched once). */
  faceJson(costume: string): Promise<FaceJson | null> {
    let p = this.faceJsons.get(costume);
    if (!p) {
      // a 404 means the costume has no face rig; other failures are asked for again later
      let failed = false;
      p = fetch(`${this.assetBase}/face/${costume}_face.json`)
        .then((r) => {
          if (r.ok) return r.json() as Promise<FaceJson>;
          if (r.status !== 404) throw new Error(`HTTP ${r.status}`);
          return null;
        })
        .catch(() => {
          failed = true;
          setTimeout(() => this.faceJsons.delete(costume), RETRY_MS);
          return null;
        });
      void p.then((f) => this.opts.onFace?.(costume, failed ? undefined : f));
      this.faceJsons.set(costume, p);
    }
    return p;
  }

  /** The cloth physics JSON of a costume, or null without one (fetched once). */
  clothJson(costume: string): Promise<CostumeClothJson | null> {
    let p = this.clothJsons.get(costume);
    if (!p) {
      p = fetchCostumeClothJson(`${this.assetBase}/cloth/${costume}_cloth.json`)
        .catch(() => {
          setTimeout(() => this.clothJsons.delete(costume), RETRY_MS);
          return null;
        });
      this.clothJsons.set(costume, p);
    }
    return p;
  }

  /**
   * A costume's model, ready to draw: the ASTC GLB where the GPU takes it (its lo GLB first, whose textures' top
   * level comes once no costume is loading: deferredMip0.ts; else, or on any failure, the plain one), with the game's
   * toon materials when the export carries the Unity materials.
   */
  private async loadModel(costume: string): Promise<LoadedGlb | null> {
    if (this.opts.share) return this.sharedModel(costume);
    this.modelLoads++;
    try {
      return await this.loadModelFrom(costume);
    } finally {
      if (--this.modelLoads === 0) void this.drainTopMips();
    }
  }

  /** The costume GLBs loaded (or loading) for share, and the ones each model's parts come from (its outfit's, its grafted head's). */
  private shared = new Map<string, SharedGlb>();
  private sharedBy = new WeakMap<THREE.Object3D, SharedGlb[]>();

  /** A copy of a costume's shared GLB (loaded once, SharedGlb), held for its model until freeParts frees the whole model. */
  private async sharedModel(costume: string): Promise<LoadedGlb | null> {
    let s = this.shared.get(costume);
    if (!s) {
      const entry: SharedGlb = { costume, loading: Promise.resolve(null), loaded: null, users: 0, freed: false };
      const drop = () => {
        entry.freed = true;
        if (this.shared.get(costume) === entry) this.shared.delete(costume);
      };
      this.modelLoads++;
      entry.loading = this.loadModelFrom(costume)
        .then((l) => {
          entry.loaded = l;
          if (!l) drop();
          return l;
        }, (e: unknown) => {
          drop(); // asked for again next time
          throw e;
        })
        .finally(() => {
          if (--this.modelLoads === 0) void this.drainTopMips();
        });
      this.shared.set(costume, (s = entry));
    }
    const loaded = await s.loading;
    if (!loaded || this.disposed) return null;
    if (s.freed) return this.sharedModel(costume); // its last model went while this one waited: loaded again
    const copy = this.copyOf(loaded);
    s.users++;
    this.sharedBy.set(copy.model, [s]);
    return copy;
  }

  /**
   * A model of its own from a shared GLB: its own nodes and skeleton (SkeletonUtils), and its own materials, each
   * drawn in its own bones' object space and the outlines following its own face's blendshapes; the GLB's geometry
   * and textures are the shared ones. The GLB is at rest, so the copy is too (its cloth and helper bones start there).
   */
  private copyOf(src: LoadedGlb): LoadedGlb {
    const model = cloneSkinned(src.model);
    const twin = new Map<THREE.Object3D, THREE.Object3D>();
    const walk = (a: THREE.Object3D, b: THREE.Object3D) => {
      twin.set(a, b);
      a.children.forEach((c, i) => walk(c, b.children[i]));
    };
    walk(src.model, model);
    // SkeletonUtils gives every skinned mesh a skeleton of its own: meshes that share one in the GLB (a skin's, an
    // outline twin's) share one again, as one bone texture and one bone update
    const skeletons = new Map<THREE.Skeleton, THREE.Skeleton>();
    for (const [a, b] of twin) {
      const orig = a as THREE.SkinnedMesh;
      if (!orig.isSkinnedMesh) continue;
      const mesh = b as THREE.SkinnedMesh;
      const sk = skeletons.get(orig.skeleton);
      if (sk) mesh.bind(sk, mesh.bindMatrix);
      else skeletons.set(orig.skeleton, mesh.skeleton);
    }
    const copies = new Map<THREE.Material, THREE.Material>();
    const own = <M extends THREE.Material>(m: M): M => {
      let c = copies.get(m);
      if (!c) copies.set(m, (c = copyMaterial(m)));
      return c as M;
    };
    for (const [a, b] of twin) {
      const orig = a as THREE.Mesh;
      if (!orig.isMesh) continue;
      const mesh = b as THREE.Mesh;
      mesh.material = Array.isArray(orig.material) ? orig.material.map(own) : own(orig.material);
      const space = objectSpaceOf(orig);
      if (space) bindObjectSpace(mesh, twin.get(space) ?? null);
    }
    const game: GameCostume | null = src.game && {
      meshes: src.game.meshes.map((g) => {
        const mesh = twin.get(g.mesh) as THREE.Mesh;
        const outline = g.outline ? (twin.get(g.outline) as THREE.Mesh) : null;
        if (outline) {
          // the face's weights, and no names of its own (the clone's Mesh constructor gave it them back): what drives
          // blendshapes by name drives the face once, as prepareLiveCostume and applyGameToonPasses leave it
          outline.morphTargetInfluences = mesh.morphTargetInfluences;
          outline.morphTargetDictionary = g.outline!.morphTargetDictionary;
        }
        return { ...g, mesh, outline, src: own(g.src), objectSpace: mesh.onBeforeRender };
      }),
      slots: src.game.slots.map((x) => ({ ...x, materials: x.materials.map(own) })),
    };
    return { model, game, astc: src.astc };
  }

  /** A model's shared GLBs let go (freeParts of the whole model): a GLB no model holds any more is freed. */
  private release(model: THREE.Object3D) {
    const from = this.sharedBy.get(model);
    if (!from) return;
    this.sharedBy.delete(model);
    for (const s of from) {
      if (--s.users > 0 || s.freed || !s.loaded) continue;
      s.freed = true;
      if (this.shared.get(s.costume) === s) this.shared.delete(s.costume);
      const scene = s.loaded.model;
      this.dropTopMips(scene);
      this.freeParts([scene], [], [], s.loaded.game?.meshes.map((g) => g.src) ?? []);
    }
  }

  /** Costume model loads in flight (loadModel) */
  private modelLoads = 0;
  /** Lo GLBs waiting for their textures' top level (what the upgrade needs of them), and how many are downloading it */
  private topMipQueue: { gltf: UpgradableGltf; url: string; tries?: number }[] = [];
  private topMipsLoading = 0;
  /** A model's grafted heads' donor scenes (graftHead), for their textures' top mip levels. */
  private graftDonors = new WeakMap<THREE.Object3D, THREE.Object3D[]>();
  /** The top mip level downloading now, to abort if its model is unloaded meanwhile (seeking around). */
  private topMipDownload: { scene: THREE.Object3D; ac: AbortController } | null = null;

  /** A model's scene and its grafted heads' donors (whose textures the head and hair kept). */
  scenesOf(model: THREE.Object3D): THREE.Object3D[] {
    const from = this.sharedBy.get(model);
    if (from) return from.flatMap((s) => (s.loaded ? [s.loaded.model] : []));
    return [model, ...(this.graftDonors.get(model) ?? [])];
  }

  /** A model freed: its top mip levels, and its grafted heads', are dropped if queued, and stopped if downloading. */
  unloaded(model: THREE.Object3D) {
    // shared GLBs' top levels go on for the other models holding them (release drops them with the last one)
    if (this.sharedBy.has(model)) return;
    for (const scene of this.scenesOf(model)) this.dropTopMips(scene);
  }

  /** A loaded GLB's scene gone: its top mip level is dropped if queued (drainTopMips skips it), stopped if downloading. */
  private dropTopMips(scene: THREE.Object3D) {
    scene.userData.__unloaded = true;
    if (this.topMipDownload?.scene === scene) this.topMipDownload.ac.abort();
  }

  /** Whether one of these scenes still waits for its textures' top mip level (an offline render waits for it). */
  topMipsPendingFor(scenes: Set<THREE.Object3D>): boolean {
    return this.topMipQueue.some((q) => scenes.has(q.gltf.scene)) || (!!this.topMipDownload && scenes.has(this.topMipDownload.scene));
  }

  /**
   * Put the queued lo GLBs' top mip level back (deferredMip0.ts), one costume after another, the first loaded first;
   * it pauses while a costume is loading (loadModel starts it again) and skips a model freed meanwhile
   * (`userData.__unloaded`, set by whoever frees it).
   */
  private async drainTopMips() {
    if (this.topMipsLoading) return;
    while (this.topMipQueue.length && !this.disposed && this.modelLoads === 0) {
      // costumes drawn now first, then in the order they loaded
      const worn = this.opts.worn?.() ?? new Set<THREE.Object3D>();
      const at = Math.max(0, this.topMipQueue.findIndex((q) => worn.has(q.gltf.scene)));
      const next = this.topMipQueue.splice(at, 1)[0];
      const scene = next.gltf.scene;
      this.topMipsLoading++;
      const ac = new AbortController();
      this.topMipDownload = { scene, ac };
      try {
        await upgradeDeferredMip0(next.gltf, next.url, { alive: () => !this.disposed && !scene.userData.__unloaded, signal: ac.signal });
        this.opts.onTopMip?.(scene);
      } catch (e) {
        // (logged) a dropped connection: once more at the back of the queue, twice at most; a missing file: half-size
        if (!ac.signal.aborted && !(e instanceof NoMip0) && (next.tries ?? 0) < 2) {
          this.topMipQueue.push({ ...next, tries: (next.tries ?? 0) + 1 });
          await new Promise((r) => setTimeout(r, 2000));
        }
      } finally {
        this.topMipsLoading--;
        this.topMipDownload = null;
      }
    }
  }

  /** Whether some costume's textures are still waiting for their top mip level (the thumbnail driver waits for them). */
  topMipsPending(): boolean {
    return this.topMipQueue.length > 0 || this.topMipsLoading > 0;
  }

  private async loadModelFrom(costume: string): Promise<LoadedGlb | null> {
    const dir = `${this.costumeBase}/${costume}`;
    const astcUrl = `${dir}/${costume}_astc.glb`;
    // a lo GLB first (the 256 px one on a slow connection; deferredMip0.ts loGlbUrls)
    const lo = loGlbUrls(astcUrl);
    const urls = [...(this.useAstc ? [...lo, astcUrl] : []), `${dir}/${costume}.glb`];
    for (const url of urls) {
      try {
        const g = await this.loader.loadAsync(url);
        if (this.disposed) return null;
        tagGltfOrigNames(g);
        const cap = this.opts.textureCap;
        const capper = cap ? (this.capper ??= new TextureCapper(this.renderer)) : null;
        const loadTexture = (i: number) =>
          (g.parser.getDependency("texture", i) as Promise<THREE.Texture>).then((tex) =>
            capper && !this.disposed ? capper.cap(tex, cap) : tex,
          );
        // an ASTC export keeps Unity's bottom-up texture rows (export_astc.py)
        const astc = g.scene.userData.textureRows === "unity";
        // the game's toon shading when the export carries the Unity materials, else MeshToon
        const game = hasUnityMaterials(g.scene) ? await prepareLiveCostume(g.scene, loadTexture, astc) : null;
        // its top level once no costume is loading (only what the upgrade needs is kept, not the GLB's binary)
        if (hasDeferredMip0(g)) this.topMipQueue.push({ gltf: upgradable(g), url });
        return { model: g.scene, game, astc };
      } catch (e) {
        if (url === urls[urls.length - 1]) throw e;
        if (isLoGlbUrl(url)) noLoGlb(url);
        if (!(isLoGlbUrl(url) || url.endsWith("_astc.glb")) || !String(e).includes("404")) console.warn(`[live] ${costume}: ${url} failed, using the next GLB`, e);
      }
    }
    return null;
  }

  /**
   * A worn key's model, ready to draw but not in the scene: the outfit's game looks in the colour of whoever's
   * face it shows, with the head's face rig and hair grafted on (graftHead) when the key has one. A head that
   * fails to load or graft leaves the outfit with its own. null if the outfit can't load (or the kit is disposed).
   */
  /**
   * How much a worn key's outfit body is scaled to stand at its head's height: the head's humanScale over the
   * outfit's (Ceras's head 0.870 on Tsuzuri's outfit 0.978: 0.89), 1 without a head or its avatar.
   */
  async bodyScale(key: string, av: AvatarJson): Promise<number> {
    const head = faceOf(key);
    if (head === outfitOf(key)) return 1;
    const headAv = await this.avatar(head).catch(() => null);
    return headAv ? graftBodyScale(av, headAv) : 1;
  }

  /**
   * A worn key's model, ready to draw but not in the scene: the outfit's game looks in the colour of whoever's
   * face it shows, with the head's face rig and hair grafted on (graftHead) when the key has one. A head that
   * fails to load or graft leaves the outfit with its own; a grafted one's body stands at the head's height (`s`,
   * bodyScale). null if the outfit can't load (or the kit is gone). `cloth` asks the cloth for departures from the game
   * (the character viewer's seatedDrape; createCostumeCloth).
   */
  async buildModel(
    key: string, av: AvatarJson, who: string, fallbackColor: string, s = 1, cloth: CostumeClothOptions = {},
  ): Promise<BuiltModel | null> {
    const outfit = outfitOf(key);
    const head = faceOf(key) !== outfit ? faceOf(key) : null;
    const donorPromise = head
      ? (async () => {
          const glb = this.loadModel(head);
          try {
            return await Promise.all([glb, this.avatar(head), this.faceJson(head), this.clothJson(head)]);
          } catch (e) {
            console.warn(`[live] ${who} head ${head}:`, e);
            // its GLB came but the rest didn't: a shared GLB's copy lets it go
            const copy = await glb.catch(() => null);
            if (copy) this.release(copy.model);
            return null;
          }
        })()
      : null;
    const ownFace = head ? null : this.faceJson(outfit);
    const [loaded, donorParts, outfitCloth] = await Promise.all([
      this.loadModel(outfit), donorPromise, this.clothJson(outfit),
    ]).catch(async (e: unknown) => {
      // the outfit failed: a shared head's copy lets its GLB go
      const d = await donorPromise;
      if (d?.[0]) this.release(d[0].model);
      throw e;
    });
    const [donor, donorAv, donorFace, donorCloth] = donorParts?.[0] ? donorParts : [null, null, null, null];
    if (!loaded || this.disposed) {
      for (const m of [loaded?.model, donorParts?.[0]?.model]) if (m) this.release(m);
      return null;
    }
    try {
      return await this.assemble(key, av, s, fallbackColor, loaded, head, donorParts, outfitCloth, ownFace, cloth);
    } catch (e) {
      // the shared GLBs' copies let them go (what's let go already is left alone)
      this.release(loaded.model);
      if (donor) this.release(donor.model);
      throw e;
    }
  }

  /** buildModel's model from the loaded outfit and head: looks, graft, body scale, face and cloth. */
  private async assemble(
    key: string, av: AvatarJson, s: number, fallbackColor: string, loaded: LoadedGlb, head: string | null,
    donorParts: [LoadedGlb | null, AvatarJson, FaceJson | null, CostumeClothJson | null] | null,
    outfitCloth: CostumeClothJson | null, ownFace: Promise<FaceJson | null> | null, cloth: CostumeClothOptions,
  ): Promise<BuiltModel> {
    const outfit = outfitOf(key);
    const [donor, donorAv, donorFace, donorCloth] = donorParts?.[0] ? donorParts : [null, null, null, null];
    const { model, game } = loaded;
    // the plain look in the colour of whoever the face belongs to (a cast costume can be another's)
    const color = MEMBER_COLORS[characterOf(donor ? head! : outfit)] ?? fallbackColor;
    const built: BuiltModel = {
      model,
      astc: loaded.astc,
      looks: game ? this.gameLooks(game, color, loaded.astc) : this.toonify(model, color),
      slots: game?.slots ?? [],
      copyFaceBones: null,
      facePairs: null,
      faceCostume: outfit,
      face: null,
      cloth: null,
      bodyScale: 1,
    };
    const own = liveFaceCopier(model);
    built.copyFaceBones = own?.copy ?? null;
    built.facePairs = own?.pairs ?? null;
    let graft: HeadGraft | null = null;
    if (donor && donorAv) {
      const donorLooks = donor.game ? this.gameLooks(donor.game, color, donor.astc) : this.toonify(donor.model, color);
      const grafted = this.graftHead(built, key, av, donor.model, donorLooks, donor.game?.slots ?? [], donorAv);
      // the head and hair that came over keep the donor GLB's textures, whose top levels are queued under its scene
      // (shared: the model holds the donor's GLB as long as it holds its outfit's; a head that didn't graft lets it go)
      const donorShared = this.sharedBy.get(donor.model);
      if (!donorShared) this.graftDonors.set(model, [...(this.graftDonors.get(model) ?? []), donor.model]);
      else if (!grafted) this.release(donor.model);
      else {
        this.sharedBy.set(model, [...(this.sharedBy.get(model) ?? []), ...donorShared]);
        this.sharedBy.delete(donor.model);
      }
      if (grafted) {
        built.faceCostume = head!;
        built.copyFaceBones = grafted.copyFaceBones;
        built.facePairs = grafted.copyFaceBones ? grafted.pairs : null;
        graft = grafted.graft;
      }
    }
    // A grafted head's body stands at the head's height (bodyScale, scaleGraftedBody in headGraft.ts, shared with the story
    // reader since #315; a head that doesn't graft leaves it as it is): applyPose places the hips in the root's space and
    // leaves their scale. The solver poses the same scaled body (scaleBody), and the cloth is built after, at each chain's
    // scale (cloth.ts).
    if (s !== 1 && graft) {
      built.bodyScale = s;
      scaleGraftedBody(model, av, graft, s, built.facePairs ?? {});
    }
    built.face = built.faceCostume === head ? donorFace : await (ownFace ?? this.faceJson(outfit));
    // a grafted head brings its hair's cloth, and the outfit's own hair goes from its cloth
    built.cloth = graft
      ? graft.cloth(outfitCloth, donorCloth, cloth)
      : outfitCloth ? createCostumeCloth(model, outfitCloth, buildCostumePathResolver(model), cloth) : null;
    return built;
  }

  /**
   * Put another costume's head and hair on an outfit (the cast's `head`; the game never mixes them): the
   * outfit's own face rig and hair go, and the donor's face rig (`3d_face_*`) and hair meshes move onto the
   * outfit (headGraft.ts, shared with the story reader). The donor's looks and avatar-track slots move to the rig,
   * and the rest of the donor is freed. Returns the face copier for the grafted face (the donor's face bones on
   * the outfit's UpperChest, neck, head and eyes) and the graft's cloth, or null if the head can't be grafted,
   * leaving the outfit as it was.
   */
  private graftHead(
    built: BuiltModel, key: string, av: AvatarJson,
    donor: THREE.Object3D, donorLooks: LookMesh[], donorSlots: MemberMaterialSlot[], donorAv: AvatarJson,
  ): { copyFaceBones: (() => void) | null; pairs: FaceBonePairs; graft: HeadGraft } | null {
    const model = built.model;
    const hairLooks = donorLooks.filter((l) => (l.mesh as THREE.SkinnedMesh).isSkinnedMesh && isHairMesh(l.mesh));
    // the outfit's own face rig and hair, with their looks' outlines
    const drop: THREE.Object3D[] = [];
    model.traverse((o) => {
      if (isFaceRoot(o) || isHairMesh(o)) drop.push(o);
    });
    const dropped = built.looks.filter((l) => inSubtree(l.mesh, drop));
    for (const l of dropped) if (l.outline) drop.push(l.outline);
    const spaces = new Map(hairLooks.map((l) => [l, l.mesh.onBeforeRender] as const));
    const graft = graftHead({
      model, av, donor, donorAv, drop,
      hair: hairLooks.flatMap((l) => (l.outline ? [l.mesh, l.outline] : [l.mesh])),
    });
    if (!graft) {
      console.warn(`[live] ${key}: keeping the outfit's own head`);
      this.freeParts([donor], donorLooks, [model]);
      return null;
    }
    // the looks follow: the outfit's dropped, the donor's hair (its object space bound again) and face rig added
    // A slot goes with the meshes drawing its materials. Not by name: a renderer with several materials (the Eye's
    // highlight and iris) loads as primitives Eye_1, Eye_2 under the slot's node `Eye`, so name matching kept the
    // outfit's eye slots (the avatar tracks lit the dropped eyes) and left the head's out (its eyes unlit by them).
    const usedBy = (looks: LookMesh[]) => {
      const mats = new Set<THREE.Material>(looks.flatMap((l) => [...l.costume, ...(l.outline ? materialList(l.outline.material) : [])]));
      return (x: MemberMaterialSlot) => x.materials.some((m) => mats.has(m));
    };
    const droppedSlot = usedBy(dropped);
    built.looks = built.looks.filter((l) => !dropped.includes(l));
    built.slots = built.slots.filter((x) => !droppedSlot(x));
    for (const l of hairLooks) if (l.mesh.onBeforeRender !== spaces.get(l)) l.objectSpace = l.mesh.onBeforeRender;
    const faceLooks = donorLooks.filter((l) => inSubtree(l.mesh, [graft.faceRoot]) && !hairLooks.includes(l));
    const grafted = [...hairLooks, ...faceLooks];
    built.looks.push(...grafted);
    built.slots.push(...donorSlots.filter(usedBy(grafted)));
    this.freeParts(drop, dropped, [model]);
    this.freeParts([donor], donorLooks.filter((l) => !grafted.includes(l)), [model]);

    const pairs = graft.pairs;
    const spine = pairs.spine03;
    const ok = spine && model.getObjectByName(spine[0]) && model.getObjectByName(spine[1]);
    return { copyFaceBones: ok ? createFaceBonesCopier(model, pairs) : null, pairs, graft };
  }

  /**
   * Swap the exported PBR materials for toon ones, and build the plain-colour alternative: the
   * member's colour with toon shading, keeping only the texture's alpha so hair cards and lace
   * stay cut out instead of turning into solid quads.
   */
  private toonify(root: THREE.Object3D, memberColor: string): LookMesh[] {
    const plainColor = new THREE.Color(memberColor).lerp(new THREE.Color("#ffffff"), 0.35);
    const looks: LookMesh[] = [];
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.frustumCulled = false; // skinned bounds don't follow the animation
      // EyeLens is the game's (nearly invisible) refraction mesh and EyeShadow is drawn by its own
      // shader; neither has a texture here, so as plain materials they'd paint the eyes flat white.
      if (HIDDEN_MESHES.test(mesh.name) || HIDDEN_MESHES.test(mesh.parent?.name ?? "")) {
        mesh.visible = false;
        return;
      }
      const array = Array.isArray(mesh.material);
      const mats = array ? (mesh.material as THREE.Material[]) : [mesh.material as THREE.Material];
      const look: LookMesh = {
        mesh, array, costume: [], plain: [], exported: [], outline: null, order: 0, objectSpace: null,
      };
      for (const mat of mats) {
        const src = mat as THREE.MeshStandardMaterial;
        const common = {
          map: src.map ?? null, transparent: src.transparent, opacity: src.opacity, alphaTest: src.alphaTest,
          side: src.side, depthWrite: src.depthWrite,
        };
        const unlit = UNLIT.test(mesh.name) || UNLIT.test(src.name);
        const m = unlit ? new THREE.MeshBasicMaterial(common) : new THREE.MeshToonMaterial({ ...common, gradientMap: this.gradient });
        m.name = src.name;
        const plain = this.plainMaterial(src, plainColor);
        if (/EyeHi|Highlight|Lens/i.test(src.name)) {
          // SrcAlpha, One, the alpha too (three's AdditiveBlending until r178)
          Object.assign(m, { blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneFactor });
          m.depthWrite = false;
          plain.visible = false; // eye sparkles would read as stray white dots on a flat figure
        }
        look.costume.push(m);
        look.plain.push(plain);
        look.exported.push(m);
      }
      mesh.material = array ? look.costume : look.costume[0];
      looks.push(look);
    });
    return looks;
  }

  /**
   * The plain-colour look of an exported material: the member's colour with toon shading, keeping
   * only the texture's alpha so hair cards and lace stay cut out instead of turning into solid quads.
   */
  private plainMaterial(src: THREE.MeshStandardMaterial, color: THREE.Color): THREE.MeshToonMaterial {
    const plain = new THREE.MeshToonMaterial({
      map: src.map ?? null, transparent: src.transparent, opacity: src.opacity, alphaTest: src.alphaTest,
      side: src.side, depthWrite: src.depthWrite, color, gradientMap: this.gradient,
    });
    plain.name = `${src.name} (plain)`;
    plain.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace(
        "#include <map_fragment>",
        "#ifdef USE_MAP\n\tdiffuseColor.a *= texture2D( map, vMapUv ).a;\n#endif",
      );
    };
    plain.customProgramCacheKey = () => "live-plain-alpha";
    return plain;
  }

  /** Looks for a costume with the game's materials (memberToon.ts), plus the plain alternative. */
  private gameLooks(game: GameCostume, memberColor: string, unityRows = false): LookMesh[] {
    const plainColor = new THREE.Color(memberColor).lerp(new THREE.Color("#ffffff"), 0.35);
    const looks = game.meshes.map((g): LookMesh => {
      const src = g.src as THREE.MeshStandardMaterial;
      // the plain look and the depth twins sample src.map through three's uv transform: flip v for an
      // ASTC export's bottom-up rows (the game shaders ignore the transform; they use UNITY_TEXTURE_ROWS)
      if (unityRows && src.map) {
        src.map.repeat.set(1, -1);
        src.map.offset.set(0, 1);
      }
      const plain = this.plainMaterial(src, plainColor);
      plain.visible = !g.plainHidden;
      return {
        mesh: g.mesh, array: false, costume: [g.mesh.material as THREE.Material], plain: [plain],
        exported: [src], outline: g.outline,
        order: g.order, objectSpace: g.objectSpace,
      };
    });
    return looks;
  }

  /** Put the costume or plain materials on `looks` (see setLook). */
  applyLook(looks: LookMesh[], plain: boolean) {
    for (const l of looks) {
      const mats = plain ? l.plain : l.costume;
      l.mesh.material = l.array ? mats : mats[0];
      // the game pass reads its object space per draw; MeshToon has no such uniforms
      if (l.objectSpace) l.mesh.onBeforeRender = plain ? () => {} : l.objectSpace;
      if (l.outline) l.outline.visible = (l.outlineOn = !plain) && l.mesh.visible;
      l.mesh.renderOrder = l.order;
      if (l.outline) l.outline.renderOrder = l.order + 0.5;
    }
  }

  /**
   * Free the GPU side of the meshes under `roots` (out of the scene) and of `looks`' materials, keeping
   * whatever is still used elsewhere: the shared gradient, and textures, geometries and skeletons the
   * scene, `keep` (a model being built), a shared GLB (share) or any other look shares (stillUsed; gameToonMaterial's
   * 1×1 defaults, …). `materials`: more to free with them.
   */
  freeParts(roots: THREE.Object3D[], looks: LookMesh[], keep: THREE.Object3D[] = [], materials: THREE.Material[] = []) {
    // a whole model freed: its top mip level, if still queued or downloading, is dropped. Not when parts of it live on in
    // `keep` (a grafted head's donor: the head and hair keep its textures, whose top levels still come, graftDonors)
    const whole = !keep.length;
    if (whole) for (const r of roots) r.userData.__unloaded = true;
    this.freeUnused(roots, looks, keep, materials);
    // and the shared GLBs only it held, once its own parts are gone (they kept what it shares with them)
    if (whole) for (const r of roots) this.release(r);
  }

  private freeUnused(roots: THREE.Object3D[], looks: LookMesh[], keep: THREE.Object3D[], extra: THREE.Material[]) {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    const textures = new Set<THREE.Texture>();
    const skeletons = new Set<THREE.Skeleton>();
    const addMaterial = (mat: MaterialSlot) => {
      for (const x of materialList(mat)) {
        if (materials.has(x)) continue;
        materials.add(x);
        for (const tex of materialTextures(x)) textures.add(tex);
      }
    };
    for (const root of roots) {
      root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh || AvatarGobos.isOverlay(o)) return; // the overlays share their mesh's geometry and one material
        geometries.add(mesh.geometry);
        addMaterial(mesh.material);
        const skin = (o as THREE.SkinnedMesh).skeleton;
        if (skin) skeletons.add(skin); // its bone texture
      });
    }
    for (const l of looks) {
      addMaterial(l.costume);
      addMaterial(l.plain);
      addMaterial(l.exported);
    }
    addMaterial(extra);
    textures.delete(this.gradient);
    const inUse = (mat: MaterialSlot) => {
      for (const x of materialList(mat)) for (const tex of materialTextures(x)) textures.delete(tex);
    };
    const used = (o: THREE.Object3D) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      inUse(mesh.material);
      geometries.delete(mesh.geometry);
      const skin = (o as THREE.SkinnedMesh).skeleton;
      if (skin) skeletons.delete(skin);
    };
    const still = this.opts.stillUsed();
    // the shared GLBs' scenes and their exported materials (copies of them draw from the same geometry and textures)
    const glbs = [...this.shared.values()].flatMap((s) => (s.loaded ? [s.loaded] : []));
    for (const k of [...still.roots, ...keep, ...glbs.map((g) => g.model)]) k.traverse(used);
    for (const g of glbs) for (const m of g.game?.meshes ?? []) inUse(m.src);
    const freed = new Set(looks);
    for (const l of still.looks) {
      if (freed.has(l)) continue;
      inUse(l.costume);
      inUse(l.plain);
      inUse(l.exported);
    }
    for (const g of geometries) g.dispose();
    for (const mat of materials) mat.dispose();
    for (const tex of textures) tex.dispose();
    for (const s of skeletons) s.dispose();
  }

}
