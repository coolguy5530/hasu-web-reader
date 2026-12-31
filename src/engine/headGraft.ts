import * as THREE from "three";
import { bindObjectSpace } from "./gameToonMaterial";
import { recordedPairs, type FaceBonePairs } from "./faceBonesCopier";
import { restHipsHeight } from "./hipsHeight";
import {
  bodyScaleAt,
  buildCostumePathResolver,
  createCostumeCloth,
  type CostumeCloth,
  type CostumeClothJson,
  type CostumeClothOptions,
  type ExternalCapsuleCollider,
} from "./cloth";
import { inSubtree } from "./sceneGraph";

/**
 * Another costume's head and hair on an outfit (the cast editor's `head`, both viewers: LiveStage and the story's
 * StageCanvas; docs/live-viewer.md "Cast editor"). The game never mixes them: this is a viewer composite.
 */

/** What a graft reads of a costume's avatar JSON (`<id>_avatar.json`, humanoid.ts AvatarJson). */
export interface GraftAvatar {
  hips: number;
  nodes: { name: string }[];
  subBones?: { move: string[]; rotate: string[] };
  /** The Avatar's humanScale (scaleGraftedBody). */
  scale: number;
  /** Humanoid bone -> node index (scaleGraftedBody finds the Head by it). */
  bones: Record<string, number>;
}

export interface HeadGraft {
  /** The donor's face rig (`3d_face_*`), on the outfit now. */
  faceRoot: THREE.Object3D;
  /** FaceBonesCopier for the grafted face: the donor's face bones, the outfit's body bones (GLTFLoader's names). */
  pairs: FaceBonePairs;
  /** The donor's hair bones that now hang from the outfit's driven bones (the top of each run; the face rig aside). */
  hairTops: THREE.Object3D[];
  /**
   * The outfit's cloth without the parts on its own hair, and the donor's cloth parts on the hair it brought (their
   * colliders and cloth nodes follow onto the outfit at their rest offsets). Build it at rest, as createCostumeCloth.
   */
  cloth(outfit: CostumeClothJson | null, donor: CostumeClothJson | null, opts?: CostumeClothOptions): CostumeCloth | null;
}

const name = THREE.PropertyBinding.sanitizeNodeName;
const materialList = (m: THREE.Material | THREE.Material[]) => (Array.isArray(m) ? m : m ? [m] : []);

/** FaceBonesCopier's recorded pairs (export_costume.py) as GLTFLoader names the nodes. */
export function sanitizedPairs(root: THREE.Object3D): FaceBonePairs {
  const out: FaceBonePairs = {};
  for (const [k, [face, body]] of Object.entries(recordedPairs(root) ?? {}) as [keyof FaceBonePairs, [string, string]][]) {
    out[k] = [name(face), name(body)];
  }
  return out;
}

export const isFaceRoot = (o: THREE.Object3D) => o.name.startsWith("3d_face");

/** A hair mesh: its renderer's CharacterMeshReference category is 1 (Hair), on the mesh or its group, or it's `Hair*`. */
export const isHairMesh = (o: THREE.Object3D) =>
  (o as THREE.Mesh).isMesh && (o.userData.meshCategory === 1 || o.parent?.userData.meshCategory === 1 || /^Hair/.test(o.name));

/** A toon outline twin (gameToonMaterial.applyGameToonPasses): its mesh's geometry and skeleton. */
const isTwin = (o: THREE.Object3D) => !!o.userData.toonOutlineOf;

export { inSubtree };

/** The bones a skinned mesh has weight on. */
function weightedBones(mesh: THREE.SkinnedMesh, out: Set<THREE.Object3D>) {
  const idx = mesh.geometry.getAttribute("skinIndex");
  const wt = mesh.geometry.getAttribute("skinWeight");
  if (!idx || !wt || !mesh.skeleton) return;
  const get = [idx.getX, idx.getY, idx.getZ, idx.getW];
  const weight = [wt.getX, wt.getY, wt.getZ, wt.getW];
  const seen = new Set<number>();
  for (let v = 0; v < idx.count; v++) {
    for (let k = 0; k < 4; k++) {
      if (!(weight[k].call(wt, v) > 0)) continue;
      const i = get[k].call(idx, v);
      if (seen.has(i)) continue;
      seen.add(i);
      const b = mesh.skeleton.bones[i];
      if (b) out.add(b);
    }
  }
}

/**
 * Put the donor's head and hair on the outfit `model`: `drop` (the outfit's own face rig, hair meshes and their twins)
 * leaves the scene graph, and the donor's face rig (`3d_face_*`) and `hair` meshes (with their outline twins) move
 * onto the outfit. Only the bones the motion drives (the avatar's humanoid nodes and sub-bones) map to the outfit's by
 * prefix swap. Every other bone the hair is weighted to (its spring chains and hair roots, even where the outfit has
 * bones of the same name at other offsets: `SP_BackHair_01` exists on Kaho and Ginko at different offsets and
 * parents) stays the donor's, grafted under its nearest driven ancestor at its offset from it in the donor's rest
 * pose. The hair skins are rebound with the donor's bind inverses and the game materials' object space follows.
 * The donor must be at rest (never posed). Returns null, with nothing changed, if the head can't be grafted (no face
 * rig, or hair bones that don't hang from the body). What's left of the donor is the caller's to free.
 */
export function graftHead(o: {
  model: THREE.Object3D;
  av: GraftAvatar;
  donor: THREE.Object3D;
  donorAv: GraftAvatar;
  hair: THREE.Mesh[];
  drop: THREE.Object3D[];
}): HeadGraft | null {
  const { model, av, donor, donorAv, hair, drop } = o;
  const prefix = av.nodes[av.hips].name.replace(/Hips$/, ""); // e.g. CerTrA_
  const donorPrefix = donorAv.nodes[donorAv.hips].name.replace(/Hips$/, "");
  const toOutfit = (n: string) => (n.startsWith(donorPrefix) ? prefix + n.slice(donorPrefix.length) : n);
  const driven = new Set(
    [...donorAv.nodes.map((n) => n.name), ...(donorAv.subBones?.move ?? []), ...(donorAv.subBones?.rotate ?? [])].map(name),
  );
  const mapped = (b: THREE.Object3D) => (driven.has(b.name) ? model.getObjectByName(name(toOutfit(b.name))) ?? null : null);

  // the donor's parts, measured in its rest pose (it has never been posed); the cloth's nodes are placed from these later
  donor.updateWorldMatrix(true, true);
  const rest = new Map<THREE.Object3D, { matrix: THREE.Matrix4; parent: THREE.Object3D | null }>();
  donor.traverse((n) => rest.set(n, { matrix: n.matrixWorld.clone(), parent: n.parent }));
  let faceRoot: THREE.Object3D | null = null;
  donor.traverse((n) => { if (!faceRoot && isFaceRoot(n)) faceRoot = n; });
  const donorPairs = sanitizedPairs(donor); // read before the face rig (which records them) moves
  const outfitPairs = sanitizedPairs(model); // the outfit's own, before its face rig goes
  // The face rig is beside the body, as the prefab has it, under no driven bone: it takes the place of the
  // outfit's own (FaceBonesCopier then puts its spine on the outfit's UpperChest).
  let outfitFaceParent: THREE.Object3D | null = null;
  model.traverse((n) => { if (!outfitFaceParent && isFaceRoot(n)) outfitFaceParent = n.parent; });
  const besideBody = (a: THREE.Object3D) => a === (faceRoot as THREE.Object3D | null)?.parent && !!outfitFaceParent;
  const target = (a: THREE.Object3D) => mapped(a) ?? (besideBody(a) ? outfitFaceParent : null);
  // the bones the hair is weighted to and their ancestors up to a driven bone: the donor's own
  const weighted = new Set<THREE.Object3D>();
  for (const m of hair) if ((m as THREE.SkinnedMesh).isSkinnedMesh && !isTwin(m)) weightedBones(m as THREE.SkinnedMesh, weighted);
  const own = new Set<THREE.Object3D>();
  for (const b of weighted) for (let n: THREE.Object3D | null = b; n && n !== donor && !own.has(n) && !mapped(n); n = n.parent) own.add(n);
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
    console.warn(`[graft] ${faceRoot ? "the head's hair bones don't hang from the body" : "the head's costume has no face rig"}; keeping the outfit's own`);
    return null;
  }
  // Unity draws a skinned mesh in its root bone's space (read before the mesh leaves its parent)
  const rootOf = new Map(hair.map((m) => {
    const n: string | undefined = m.userData.rootBone ?? m.parent?.userData.rootBone;
    return [m, n ? donor.getObjectByName(name(n)) ?? null : null] as const;
  }));
  // the cloth files name nodes by their path in the prefab: resolved now, before anything moves
  const outfitResolve = buildCostumePathResolver(model);
  const donorResolve = buildCostumePathResolver(donor);
  const donorRoot = donorResolve("");
  const outfitRoot = outfitResolve("");

  // the outfit's own face rig and hair: out of the scene graph
  const outfitHair = drop.filter((n) => (n as THREE.SkinnedMesh).isSkinnedMesh && !isTwin(n)) as THREE.SkinnedMesh[];
  for (const n of drop) n.removeFromParent();

  const moved = new Set<THREE.Object3D>(tops);
  tops.forEach((n, i) => {
    const anc = anchors[i]!;
    const rel = anc.matrixWorld.clone().invert().multiply(n.matrixWorld);
    target(anc)!.add(n);
    rel.decompose(n.position, n.quaternion, n.scale);
  });

  // the hair skins (their outline twins share the skeleton) onto the outfit; bones without weight only need to be
  // somewhere on it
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
  const objectSpaced = (mesh: THREE.Mesh) => materialList(mesh.material).some((x) => (x as THREE.ShaderMaterial).uniforms?.uObjectToWorld);
  for (const m of hair) {
    meshGroup.add(m);
    moved.add(m);
    if ((m as THREE.SkinnedMesh).isSkinnedMesh) rebind(m as THREE.SkinnedMesh);
    const root = rootOf.get(m);
    if (root && objectSpaced(m)) bindObjectSpace(m, own.has(root) ? root : mapped(root));
  }

  // FaceBonesCopier for the grafted face: the donor's face bones, the outfit's body bones (its own recorded
  // pairs: what GetBoneTransform finds on its Avatar). Recorded on the face rig too, as the export records them, for
  // what reads them from the model (the story's tears).
  const pairs: FaceBonePairs = {};
  for (const [k, v] of Object.entries(donorPairs) as [keyof FaceBonePairs, [string, string]][]) {
    pairs[k] = [v[0], outfitPairs[k]?.[1] ?? name(toOutfit(v[1]))];
  }
  (faceRoot as THREE.Object3D).userData.faceBonesCopier = pairs;
  (faceRoot as THREE.Object3D).userData.grafted = true;
  // The copier turns the face rig's neck and head as the body's, but their lengths are the donor's: the face would
  // sit apart from the hair, which hangs from the outfit's head (1.5 cm with Ginko's head on Ceras's uniform). At the
  // outfit body's offsets the face rig's head is the outfit's head, as an ungrafted costume's is its body's. (The
  // story's tears follow: StoryTears.attach.)
  for (const k of ["neck", "head"] as const) {
    const face = pairs[k] && model.getObjectByName(pairs[k][0]);
    const body = pairs[k] && model.getObjectByName(pairs[k][1]);
    if (face && body) face.position.copy(body.position);
  }

  const isMoved = (n: THREE.Object3D | null) => !!n && inSubtree(n, moved);
  /**
   * A donor node the donor's cloth names, on the outfit: what moved is itself, a driven bone the outfit's, the prefab
   * root the outfit's; anything else (a cloth component's node, a collider) is grafted like the hair, under the
   * nearest of those (or of the nodes already carried) in the donor as loaded, at its rest offset from it.
   */
  const carried = new Map<THREE.Object3D, THREE.Object3D | null>();
  const carry = (n: THREE.Object3D | null): THREE.Object3D | null => {
    if (!n || !rest.has(n)) return null;
    if (isMoved(n)) return n;
    if (n === donorRoot) return outfitRoot;
    const m = mapped(n);
    if (m) return m;
    if (carried.has(n)) return carried.get(n)!;
    let a = rest.get(n)!.parent;
    while (a && a !== donorRoot && !carried.get(a) && !isMoved(a) && !mapped(a)) a = rest.get(a)?.parent ?? null;
    const at = a ? carry(a) : null;
    if (at && a) {
      const rel = rest.get(a)!.matrix.clone().invert().multiply(rest.get(n)!.matrix);
      at.add(n);
      rel.decompose(n.position, n.quaternion, n.scale);
    }
    carried.set(n, at ? n : null);
    return at ? n : null;
  };

  return {
    faceRoot,
    pairs,
    hairTops: tops.filter((n) => n !== faceRoot),
    cloth(outfitJson, donorJson, opts = {}) {
      // the outfit's bones only its dropped hair is weighted to (and their parents below a driven bone)
      const ownDriven = new Set(
        [...av.nodes.map((n) => n.name), ...(av.subBones?.move ?? []), ...(av.subBones?.rotate ?? [])].map(name),
      );
      const upTo = (bones: Set<THREE.Object3D>) => {
        const out = new Set<THREE.Object3D>();
        for (const b of bones) for (let n: THREE.Object3D | null = b; n && n !== model && !out.has(n) && !ownDriven.has(n.name); n = n.parent) out.add(n);
        return out;
      };
      const hairBones = new Set<THREE.Object3D>();
      for (const m of outfitHair) weightedBones(m, hairBones);
      const keptBones = new Set<THREE.Object3D>();
      model.traverse((n) => {
        if ((n as THREE.SkinnedMesh).isSkinnedMesh && !isTwin(n) && !isMoved(n)) weightedBones(n as THREE.SkinnedMesh, keptBones);
      });
      const kept = upTo(keptBones);
      const hairOnly = new Set([...upTo(hairBones)].filter((b) => !kept.has(b)));
      const dropped = new Set(drop);
      const parts = [
        outfitJson && headCloth(model, outfitJson, outfitResolve, (n) => !!n && !hairOnly.has(n) && !inSubtree(n, dropped), { cloth: opts }),
        donorJson && headCloth(model, donorJson, (p) => carry(donorResolve(p)), isMoved, {
          keepPath: (p) => isMoved(donorResolve(p)), cloth: opts,
        }),
      ];
      return combineCloths(parts.filter((c): c is CostumeCloth => !!c));
    },
  };
}

/**
 * How much an outfit body is scaled to stand at a grafted head's height: the head's humanScale over the outfit's
 * (Ceras's head 0.870 on Tsuzuri's outfit 0.978: 0.89), 1 within 0.1%.
 */
export function graftBodyScale(outfit: GraftAvatar, head: GraftAvatar): number {
  const s = head.scale / outfit.scale;
  return Math.abs(s - 1) > 1e-3 ? s : 1;
}

/**
 * Stand a grafted model at its head's height (`s`, graftBodyScale; both viewers, docs/live-viewer.md "She stands at
 * the head's height"): the hips bone scales the outfit body (its recorded or retargeted positions stay put: the hips
 * are placed in the root's space and their scale moves only what hangs from them), the body's Head bone undoes it (the
 * head and the hair hung from it at their own size), and so does each grafted hair bone hung from another scaled bone.
 * The face rig (put at UpperChest at its own scale by FaceBonesCopier) takes the scaled neck and head lengths. Each
 * scaled node carries its factor in `userData.bodyScale`, which the cloth reads (createCostumeCloth: build it after)
 * and so does whatever hangs things from the bones (bodyScaleAt). The hips' rest position is scaled too, so the
 * scaled legs reach the floor at rest, and the rest hips height the story motions retarget by (restHipsHeight) is
 * measured again from it. `pairs`: the face rig's FaceBonesCopier pairs (none if no copier drives it). Call it once,
 * at rest, before any motion.
 */
export function scaleGraftedBody(
  model: THREE.Object3D, av: GraftAvatar, graft: HeadGraft, s: number, pairs: FaceBonePairs = graft.pairs,
): void {
  if (s === 1) return;
  const byName = (n: string) => model.getObjectByName(name(n));
  const hipsNode = byName(av.nodes[av.hips].name);
  const headNode = av.bones.Head !== undefined ? byName(av.nodes[av.bones.Head].name) : undefined;
  const scaleBy = (n: THREE.Object3D, k: number) => {
    n.scale.multiplyScalar(k);
    n.userData.bodyScale = (n.userData.bodyScale ?? 1) * k;
  };
  if (hipsNode) {
    scaleBy(hipsNode, s);
    hipsNode.position.multiplyScalar(s); // (under the Reference, at the root)
  }
  if (headNode) scaleBy(headNode, 1 / s);
  for (const k of ["neck", "head"] as const) {
    const face = pairs[k] && model.getObjectByName(pairs[k][0]);
    if (face) face.position.multiplyScalar(s);
  }
  for (const n of graft.hairTops) {
    const ws = bodyScaleAt(n.parent, model); // the scale this gave the bone it hangs from
    if (Math.abs(ws - 1) > 1e-3) scaleBy(n, 1 / ws);
  }
  model.updateMatrixWorld(true);
  delete model.userData.restHipsHeight;
  restHipsHeight(model);
}

/**
 * A costume's cloth with only the parts on nodes `keep` accepts (a bone cloth by its roots, a mesh cloth by its
 * renderers, a UTJ spring by its bone, a rotation constraint by its node), and only the colliders those use.
 * `keepPath` decides from the path before `resolve` (which may move the node) runs; `cloth` goes to createCostumeCloth.
 */
function headCloth(
  model: THREE.Object3D,
  json: CostumeClothJson,
  resolve: (path: string) => THREE.Object3D | null,
  keep: (n: THREE.Object3D | null) => boolean,
  { keepPath = (p: string) => keep(resolve(p)), cloth = {} }: { keepPath?: (path: string) => boolean; cloth?: CostumeClothOptions } = {},
): CostumeCloth | null {
  const used = new Set<number>();
  const remap = (ids: number[] | undefined, map: Map<number, number>) => ids?.map((i) => map.get(i)!).filter((i) => i !== undefined);
  const colliders = <T>(list: T[]) => {
    const map = new Map<number, number>();
    const out: T[] = [];
    [...used].sort((a, b) => a - b).forEach((i) => {
      if (!list[i]) return;
      map.set(i, out.length);
      out.push(list[i]);
    });
    return { map, out };
  };
  const rotationConstraints = json.rotationConstraints?.filter((r) => keepPath(r.path));
  let filtered: CostumeClothJson;
  if (json.system === "utj") {
    const managers = json.managers
      .map((m) => ({ ...m, bones: m.bones.filter((b) => keepPath(b.path)) }))
      .filter((m) => m.bones.length);
    for (const m of managers) for (const b of m.bones) for (const i of [...(b.sphereColliders ?? []), ...(b.capsuleColliders ?? []), ...(b.panelColliders ?? [])]) used.add(i);
    const { map, out } = colliders(json.colliders);
    filtered = {
      ...json, colliders: out, rotationConstraints,
      managers: managers.map((m) => ({
        ...m,
        bones: m.bones.map((b) => ({
          ...b, sphereColliders: remap(b.sphereColliders, map), capsuleColliders: remap(b.capsuleColliders, map), panelColliders: remap(b.panelColliders, map),
        })),
      })),
    };
    if (!managers.length && !rotationConstraints?.length) return null;
  } else {
    const cloths = json.cloths.filter((cl) => (cl.type === "bone" ? cl.roots ?? [] : cl.renderers ?? []).some(keepPath));
    for (const cl of cloths) for (const i of cl.collision.colliders) used.add(i);
    const { map, out } = colliders(json.colliders);
    filtered = {
      ...json, colliders: out, rotationConstraints,
      cloths: cloths.map((cl) => ({ ...cl, collision: { ...cl.collision, colliders: remap(cl.collision.colliders, map)! } })),
    };
    if (!cloths.length && !rotationConstraints?.length) return null;
  }
  return createCostumeCloth(model, filtered, resolve, cloth);
}

/** Several cloths stepped as one (each is its own MagicaCloth / SpringManager set in the game too). */
export function combineCloths(cloths: CostumeCloth[]): CostumeCloth | null {
  if (cloths.length <= 1) return cloths[0] ?? null;
  const sum = (k: keyof CostumeCloth["stats"]) => cloths.reduce((s, c) => s + c.stats[k], 0);
  return {
    system: cloths.some((c) => c.system === "magica2") ? "magica2" : "utj",
    stats: { chains: sum("chains"), particles: sum("particles"), meshes: sum("meshes"), colliders: sum("colliders") },
    update: (dt: number, extra?: readonly ExternalCapsuleCollider[]) => cloths.forEach((c) => c.update(dt, extra)),
    reset: () => cloths.forEach((c) => c.reset()),
    rebase: (rot, move) => cloths.forEach((c) => c.rebase(rot, move)),
    pose: () => cloths.forEach((c) => c.pose()),
    dispose: () => cloths.forEach((c) => c.dispose()),
    particles: () => cloths.flatMap((c) => c.particles?.() ?? []),
    restPose: () => new Map(cloths.flatMap((c) => [...c.restPose()])),
  };
}
