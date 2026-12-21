/**
 * Costume models for the choreo viewer and the character viewer: a worn key's model (an outfit, or "outfit+head"
 * with another costume's head and hair grafted on) with the game's toon looks, its face rig, sub-bones and cloth,
 * loaded from 3d/costume/ (scripts/export_costume.py, the story reader's export too), live/face/ and live/cloth/. LiveStage
 * builds its members' rigs with it; the character viewer (src/characters/) builds models without a live.
 */
import * as THREE from "three";
import type { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { hasDeferredMip0, isLoGlbUrl, loGlbUrls, noLoGlb, NoMip0, upgradable, upgradeDeferredMip0, type UpgradableGltf } from "../engine/deferredMip0";
import { RETRY_MS } from "./chunkCache";
import type { AvatarJson } from "./humanoid";
import type { FaceJson } from "./face";
import { hasUnityMaterials, prepareLiveCostume, type GameCostume, type MemberMaterialSlot } from "./memberToon";
import { createFaceBonesCopier, type FaceBonePairs } from "../engine/faceBonesCopier";
import { graftHead, inSubtree, isFaceRoot, isHairMesh, sanitizedPairs, type HeadGraft } from "../engine/headGraft";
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
  private async loadModel(costume: string): Promise<{ model: THREE.Object3D; game: GameCostume | null; astc: boolean } | null> {
    this.modelLoads++;
    try {
      return await this.loadModelFrom(costume);
    } finally {
      if (--this.modelLoads === 0) void this.drainTopMips();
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
    return [model, ...(this.graftDonors.get(model) ?? [])];
  }

  /** A model freed: its top mip levels, and its grafted heads', are dropped if queued, and stopped if downloading. */
  unloaded(model: THREE.Object3D) {
    for (const scene of this.scenesOf(model)) {
      scene.userData.__unloaded = true;
      if (this.topMipDownload?.scene === scene) this.topMipDownload.ac.abort();
    }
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

  private async loadModelFrom(costume: string): Promise<{ model: THREE.Object3D; game: GameCostume | null; astc: boolean } | null> {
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
    const s = headAv ? headAv.scale / av.scale : 1;
    return Math.abs(s - 1) > 1e-3 ? s : 1;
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
      ? Promise.all([this.loadModel(head), this.avatar(head), this.faceJson(head), this.clothJson(head)]).catch((e) => {
          console.warn(`[live] ${who} head ${head}:`, e);
          return null;
        })
      : null;
    const ownFace = head ? null : this.faceJson(outfit);
    const [loaded, donorParts, outfitCloth] = await Promise.all([
      this.loadModel(outfit), donorPromise, this.clothJson(outfit),
    ]);
    const [donor, donorAv, donorFace, donorCloth] = donorParts?.[0] ? donorParts : [null, null, null, null];
    if (!loaded || this.disposed) return null;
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
      this.graftDonors.set(model, [...(this.graftDonors.get(model) ?? []), donor.model]);
      if (grafted) {
        built.faceCostume = head!;
        built.copyFaceBones = grafted.copyFaceBones;
        built.facePairs = grafted.copyFaceBones ? grafted.pairs : null;
        graft = grafted.graft;
      }
    }
    // A grafted head's body stands at the head's height (bodyScale; a head that doesn't graft leaves it as it is): the hips bone scales the outfit body (the recorded
    // positions stay put: applyPose places the hips in the root's space and leaves their scale), the body's Head bone
    // undoes it (the head and the hair hung from it at their own size), and so does each grafted hair bone hung from
    // another scaled bone. The face rig (put at UpperChest at its own scale by the copier) takes the scaled neck and
    // head lengths. The solver poses the same scaled body (scaleBody), and the cloth is built after, at each chain's
    // world scale (cloth.ts).
    if (s !== 1 && graft) {
      built.bodyScale = s;
      const byName = (n: string) => model.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(n));
      const hipsNode = byName(av.nodes[av.hips].name);
      const headNode = av.bones.Head !== undefined ? byName(av.nodes[av.bones.Head].name) : undefined;
      const scaleBy = (n: THREE.Object3D, k: number) => {
        n.scale.multiplyScalar(k);
        n.userData.bodyScale = (n.userData.bodyScale ?? 1) * k; // the cloth's scale follows (cloth.ts)
      };
      if (hipsNode) scaleBy(hipsNode, s);
      if (headNode) scaleBy(headNode, 1 / s);
      for (const k of ["neck", "head"] as const) {
        const face = built.facePairs?.[k] && model.getObjectByName(built.facePairs[k][0]);
        if (face) face.position.multiplyScalar(s);
      }
      model.updateMatrixWorld(true);
      for (const n of graft.hairTops) {
        let ws = 1; // the scale this block gave the bone it hangs from
        for (let p: THREE.Object3D | null = n.parent; p && p !== model; p = p.parent) ws *= p.userData.bodyScale ?? 1;
        if (Math.abs(ws - 1) > 1e-3) scaleBy(n, 1 / ws);
      }
      model.updateMatrixWorld(true);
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
          m.blending = THREE.AdditiveBlending;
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
      if (l.outline) l.outline.visible = l.outlineOn = !plain;
      l.mesh.renderOrder = l.order;
      if (l.outline) l.outline.renderOrder = l.order + 0.5;
    }
  }

  /**
   * Free the GPU side of the meshes under `roots` (out of the scene) and of `looks`' materials, keeping
   * whatever is still used elsewhere: the shared gradient, and textures, geometries and skeletons the
   * scene, `keep` (a model being built) or any other look shares (stillUsed; gameToonMaterial's 1×1 defaults, …).
   */
  freeParts(roots: THREE.Object3D[], looks: LookMesh[], keep: THREE.Object3D[] = []) {
    for (const r of roots) r.userData.__unloaded = true; // (its top mip level, if still queued or downloading, is dropped)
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
    for (const k of [...still.roots, ...keep]) k.traverse(used);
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
