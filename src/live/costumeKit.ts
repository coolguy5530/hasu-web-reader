/**
 * Costume models for the choreo viewer and the character viewer: a worn key's model (an outfit, or "outfit+head"
 * with another costume's head and hair grafted on) with the game's toon looks, its face rig, sub-bones and cloth,
 * loaded from 3d/costume/ (scripts/export_costume.py, the story reader's export too), live/face/ and live/cloth/. LiveStage
 * builds its members' rigs with it; the character viewer (src/characters/) builds models without a live.
 */
import * as THREE from "three";
import type { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { RETRY_MS } from "./chunkCache";
import type { AvatarJson } from "./humanoid";
import type { FaceJson } from "./face";
import { hasUnityMaterials, prepareLiveCostume, type GameCostume, type MemberMaterialSlot } from "./memberToon";
import { bindObjectSpace } from "../engine/gameToonMaterial";
import { createFaceBonesCopier, recordedPairs, type FaceBonePairs } from "../engine/faceBonesCopier";
import { assetUrl } from "../remoteAssets";
import { createCostumeCloth, fetchCostumeClothJson, tagGltfOrigNames, type CostumeCloth, type CostumeClothJson } from "../engine/cloth";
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
 * FaceBonesCopier's pairs for a costume (createFaceBonesCopier): the ones export_costume.py records from
 * the prefab's FaceBonesCopier (e.g. Kah_LEye on KahDeA_LEye; all 475 costumes have them, spine included),
 * as GLTFLoader names the nodes.
 */
export function faceBonePairs(model: THREE.Object3D): FaceBonePairs {
  const name = THREE.PropertyBinding.sanitizeNodeName;
  const out: FaceBonePairs = {};
  for (const [k, [face, body]] of Object.entries(recordedPairs(model) ?? {}) as [keyof FaceBonePairs, [string, string]][]) {
    out[k] = [name(face), name(body)];
  }
  return out;
}

/**
 * The face copier for a costume, or null. Only with its spine pair: the face rig is beside the body, as the
 * prefab has it, and nothing else would bring it to the body.
 */
export function liveFaceCopier(model: THREE.Object3D): { copy: () => void; pairs: FaceBonePairs } | null {
  const pairs = faceBonePairs(model);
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
   * A costume's model, ready to draw: the ASTC GLB where the GPU takes it (else, or on any failure, the
   * plain one), with the game's toon materials when the export carries the Unity materials.
   */
  private async loadModel(costume: string): Promise<{ model: THREE.Object3D; game: GameCostume | null; astc: boolean } | null> {
    const dir = `${this.costumeBase}/${costume}`;
    const urls = [...(this.useAstc ? [`${dir}/${costume}_astc.glb`] : []), `${dir}/${costume}.glb`];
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
        return { model: g.scene, game, astc };
      } catch (e) {
        if (url === urls[urls.length - 1]) throw e;
        if (!url.endsWith("_astc.glb") || !String(e).includes("404")) console.warn(`[live] ${costume}: ${url} failed, using the plain GLB`, e);
      }
    }
    return null;
  }

  /**
   * A worn key's model, ready to draw but not in the scene: the outfit's game looks in the colour of whoever's
   * face it shows, with the head's face rig and hair grafted on (graftHead) when the key has one. A head that
   * fails to load or graft leaves the outfit with its own. null if the outfit can't load (or the kit is disposed).
   */
  async buildModel(key: string, av: AvatarJson, who: string, fallbackColor: string): Promise<BuiltModel | null> {
    const outfit = outfitOf(key);
    const head = faceOf(key) !== outfit ? faceOf(key) : null;
    const donorPromise = head
      ? Promise.all([this.loadModel(head), this.avatar(head), this.faceJson(head)]).catch((e) => {
          console.warn(`[live] ${who} head ${head}:`, e);
          return null;
        })
      : null;
    const ownFace = head ? null : this.faceJson(outfit);
    const [loaded, donorParts, outfitCloth] = await Promise.all([
      this.loadModel(outfit), donorPromise, this.clothJson(outfit),
    ]);
    const [donor, donorAv, donorFace] = donorParts?.[0] ? donorParts : [null, null, null];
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
    };
    const own = liveFaceCopier(model);
    built.copyFaceBones = own?.copy ?? null;
    built.facePairs = own?.pairs ?? null;
    if (donor && donorAv) {
      const donorLooks = donor.game ? this.gameLooks(donor.game, color, donor.astc) : this.toonify(donor.model, color);
      const grafted = this.graftHead(built, key, av, donor.model, donorLooks, donor.game?.slots ?? [], donorAv);
      if (grafted) {
        built.faceCostume = head!;
        built.copyFaceBones = grafted.copyFaceBones;
        built.facePairs = grafted.copyFaceBones ? grafted.pairs : null;
      }
    }
    built.face = built.faceCostume === head ? donorFace : await (ownFace ?? this.faceJson(outfit));
    built.cloth = outfitCloth ? createCostumeCloth(model, outfitCloth) : null;
    return built;
  }

  /**
   * Put another costume's head and hair on an outfit (the cast's `head`; the game never mixes them):
   * the outfit's own face rig and hair go, and the donor's face rig (`3d_face_*`) and hair meshes move
   * onto the outfit. Only the bones the recording drives (humanoid and sub-bones) map to the outfit's by
   * name. Every other bone the hair is weighted to (its spring chains and hair roots, even where the
   * outfit has bones of the same name at other offsets) stays the donor's, grafted under its nearest
   * driven ancestor at its offset from it in the donor's rest pose. The hair skins are rebound with the
   * donor's bind inverses, the game materials' object space follows, the donor's looks and avatar-track
   * slots move to the rig, and the rest of the donor is freed. Returns the face copier for the grafted
   * face (the donor's face bones on the outfit's UpperChest, neck, head and eyes), or null if the head
   * can't be grafted, leaving the outfit as it was.
   */
  private graftHead(
    built: BuiltModel, key: string, av: AvatarJson,
    donor: THREE.Object3D, donorLooks: LookMesh[], donorSlots: MemberMaterialSlot[], donorAv: AvatarJson,
  ): { copyFaceBones: (() => void) | null; pairs: FaceBonePairs } | null {
    const model = built.model;
    const name = THREE.PropertyBinding.sanitizeNodeName;
    const prefix = av.nodes[av.hips].name.replace(/Hips$/, ""); // e.g. CerTrA_
    const donorPrefix = donorAv.nodes[donorAv.hips].name.replace(/Hips$/, "");
    const toOutfit = (n: string) => (n.startsWith(donorPrefix) ? prefix + n.slice(donorPrefix.length) : n);
    const driven = new Set(
      [...donorAv.nodes.map((n) => n.name), ...(donorAv.subBones?.move ?? []), ...(donorAv.subBones?.rotate ?? [])].map(name),
    );
    const mapped = (o: THREE.Object3D) => (driven.has(o.name) ? model.getObjectByName(name(toOutfit(o.name))) ?? null : null);
    const isFaceRoot = (o: THREE.Object3D) => o.name.startsWith("3d_face");
    const hairNode = (slots: MemberMaterialSlot[]) => new Set(slots.filter((x) => x.category === 1).map((x) => x.node));
    const inSubtree = (o: THREE.Object3D, roots: THREE.Object3D[]) => {
      for (let p: THREE.Object3D | null = o; p; p = p.parent) if (roots.includes(p)) return true;
      return false;
    };

    // the donor's parts, measured in its rest pose (it has never been posed)
    donor.updateWorldMatrix(true, true);
    const donorHair = hairNode(donorSlots);
    let faceRoot: THREE.Object3D | null = null;
    donor.traverse((o) => { if (!faceRoot && isFaceRoot(o)) faceRoot = o; });
    const donorPairs = faceBonePairs(donor); // read before the face rig (which records them) moves
    const outfitPairs = built.facePairs ?? {}; // the outfit's own, before its face rig goes
    // The face rig is beside the body, as the prefab has it, under no driven bone: it takes the place of the
    // outfit's own (FaceBonesCopier then puts its spine on the outfit's UpperChest).
    let outfitFaceParent: THREE.Object3D | null = null;
    model.traverse((o) => { if (!outfitFaceParent && isFaceRoot(o)) outfitFaceParent = o.parent; });
    const besideBody = (a: THREE.Object3D) => a === (faceRoot as THREE.Object3D | null)?.parent && !!outfitFaceParent;
    const target = (a: THREE.Object3D) => mapped(a) ?? (besideBody(a) ? outfitFaceParent : null);
    const hairLooks = donorLooks.filter((l) => {
      const sm = l.mesh as THREE.SkinnedMesh;
      return sm.isSkinnedMesh && (donorHair.has(sm.name) || /^Hair/.test(sm.name));
    });
    const faceLooks = faceRoot ? donorLooks.filter((l) => inSubtree(l.mesh, [faceRoot!])) : [];
    // the bones the hair is weighted to and their ancestors up to a driven bone: the donor's own
    const own = new Set<THREE.Object3D>();
    for (const l of hairLooks) {
      const h = l.mesh as THREE.SkinnedMesh;
      const idx = h.geometry.getAttribute("skinIndex");
      const wt = h.geometry.getAttribute("skinWeight");
      if (!idx || !wt) continue;
      const get = [idx.getX, idx.getY, idx.getZ, idx.getW];
      const weight = [wt.getX, wt.getY, wt.getZ, wt.getW];
      for (let v = 0; v < idx.count; v++) {
        for (let k = 0; k < 4; k++) {
          if (!(weight[k].call(wt, v) > 0)) continue;
          for (let o: THREE.Object3D | null = h.skeleton.bones[get[k].call(idx, v)]; o && o !== donor && !own.has(o) && !mapped(o); o = o.parent) own.add(o);
        }
      }
    }
    // each run of them, and the face rig, hangs from a driven bone
    const tops = [...own].filter((b) => !own.has(b.parent!));
    if (faceRoot) tops.push(faceRoot);
    const anchors = tops.map((n) => {
      let a = n.parent;
      while (a && a !== donor && !mapped(a)) a = a.parent;
      if (n === faceRoot && (!a || a === donor) && n.parent && besideBody(n.parent)) return n.parent;
      return a && a !== donor ? a : null;
    });
    if (!faceRoot || anchors.includes(null)) {
      console.warn(`[live] ${key}: the head's ${faceRoot ? "hair bones don't hang from the body" : "costume has no face rig"}; keeping the outfit's own`);
      this.freeParts([donor], donorLooks, [model]);
      return null;
    }
    // Unity draws a skinned mesh in its root bone's space (read before the mesh leaves its parent)
    const rootOf = new Map(hairLooks.map((l) => {
      const n: string | undefined = l.mesh.userData.rootBone ?? l.mesh.parent?.userData.rootBone;
      return [l, n ? donor.getObjectByName(name(n)) ?? null : null] as const;
    }));

    // the outfit's own face rig and hair: out of the scene graph, their looks and slots dropped
    const ownHair = hairNode(built.slots);
    const drop: THREE.Object3D[] = [];
    model.traverse((o) => {
      if (isFaceRoot(o) || ((o as THREE.Mesh).isMesh && (ownHair.has(o.name) || /^Hair/.test(o.name)))) drop.push(o);
    });
    const dropped = built.looks.filter((l) => inSubtree(l.mesh, drop));
    for (const l of dropped) if (l.outline) drop.push(l.outline);
    built.looks = built.looks.filter((l) => !dropped.includes(l));
    built.slots = built.slots.filter((x) => !ownHair.has(x.node) && !dropped.some((l) => l.mesh.name === x.node));
    for (const o of drop) o.removeFromParent();

    tops.forEach((n, i) => {
      const anc = anchors[i]!;
      const rel = anc.matrixWorld.clone().invert().multiply(n.matrixWorld);
      target(anc)!.add(n);
      rel.decompose(n.position, n.quaternion, n.scale);
    });

    // the hair skins (their outline and depth twins share the skeleton) onto the outfit; bones without
    // weight only need to be somewhere on it
    const meshGroup = model.getObjectByName("Cos")?.parent ?? model;
    const anywhere = (model.getObjectByName(name(av.nodes[av.hips].name)) ?? model) as THREE.Bone;
    const skeletons = new Map<THREE.Skeleton, THREE.Skeleton>();
    const rebind = (mesh: THREE.SkinnedMesh) => {
      let sk = skeletons.get(mesh.skeleton);
      if (!sk) {
        sk = new THREE.Skeleton(mesh.skeleton.bones.map((b) => (own.has(b) ? b : (mapped(b) as THREE.Bone) ?? anywhere)), mesh.skeleton.boneInverses);
        skeletons.set(mesh.skeleton, sk);
      }
      mesh.bind(sk, mesh.bindMatrix);
    };
    const objectSpaced = (mesh: THREE.Mesh | null) =>
      !!mesh && materialList(mesh.material).some((x) => (x as THREE.ShaderMaterial).uniforms?.uObjectToWorld);
    for (const l of hairLooks) {
      meshGroup.add(l.mesh);
      if (l.outline) meshGroup.add(l.outline);
      for (const mesh of [l.mesh, l.outline]) if ((mesh as THREE.SkinnedMesh | null)?.isSkinnedMesh) rebind(mesh as THREE.SkinnedMesh);
      const root = rootOf.get(l);
      if (root && objectSpaced(l.mesh)) {
        const space = own.has(root) ? root : mapped(root);
        bindObjectSpace(l.mesh, space);
        l.objectSpace = l.mesh.onBeforeRender;
        if (objectSpaced(l.outline)) bindObjectSpace(l.outline!, space);
      }
    }
    const grafted = [...hairLooks, ...faceLooks];
    built.looks.push(...grafted);
    const graftedNodes = new Set(grafted.map((l) => l.mesh.name));
    built.slots.push(...donorSlots.filter((x) => graftedNodes.has(x.node)));
    this.freeParts(drop, dropped, [model]);
    this.freeParts([donor], donorLooks.filter((l) => !grafted.includes(l)), [model]);

    // FaceBonesCopier for the grafted face: the donor's face bones, the outfit's body bones (its own recorded
    // pairs: what GetBoneTransform finds on its Avatar)
    const pairs: FaceBonePairs = {};
    for (const [k, v] of Object.entries(donorPairs) as [keyof FaceBonePairs, [string, string]][]) {
      pairs[k] = [v[0], outfitPairs[k]?.[1] ?? name(toOutfit(v[1]))];
    }
    const spine = pairs.spine03;
    const ok = spine && model.getObjectByName(spine[0]) && model.getObjectByName(spine[1]);
    return { copyFaceBones: ok ? createFaceBonesCopier(model, pairs) : null, pairs };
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
