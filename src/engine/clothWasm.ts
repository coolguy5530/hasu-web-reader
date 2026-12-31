/**
 * MagicaCloth 2 costumes' cloth on the Rust solver (rust/cloth-wasm, built into clothWasm.wasm): the same solver as
 * cloth.ts's, ported to Rust by kekeer717 (github.com/kekeer717/Hasu-Web-Reader-Rust, 2026-12-29), about twice as fast.
 * This file packs a costume's cloth into the solver's flat buffers once, then each frame copies the tracked nodes'
 * world matrices in and the solved bones and skirt vertices out.
 *
 * The module is fetched with the first cloth JSON (fetchCostumeClothJson calls loadClothWasm); createCostumeCloth uses
 * it once it's loaded and cloth.ts's own solver otherwise: no WebAssembly, the fetch failed or took over
 * LOAD_TIMEOUT_MS, the solver couldn't read a costume's cloth, a call trapped (the module is then left alone: a panic
 * leaves its lock held), or `?cloth=ts`, which keeps the TS solver for comparisons. scripts/cloth_check.ts loads it
 * with initClothWasm (CLOTH_WASM=<file>) to check it against Unity.
 */
import * as THREE from "three";
import type {
  ClothParticles, ClothRestPose, CostumeCloth, CostumeClothOptions, CurveParam, ExternalCapsuleCollider,
  MagicaClothComponentJson, MagicaClothJson, MagicaColliderJson,
} from "./cloth";
import {
  bodyScaleAt, clothGeometry, collectSkinnedMeshes, isSyntheticTwin, origNameOf, releaseClothGeometry,
} from "./cloth";
import { findLegs } from "./seatedDrape";
import { inSubtree } from "./sceneGraph";

// ---- The module ----------------------------------------------------------------------------------

interface ClothExports {
  memory: WebAssembly.Memory;
  wasm_alloc(len: number): number;
  wasm_dealloc(ptr: number, len: number): void;
  cloth_create(f32Ptr: number, f32Len: number, i32Ptr: number, i32Len: number): number;
  cloth_destroy(handle: number): void;
  cloth_reset(handle: number): void;
  /** Absent from a module built before it (then a rebase resets). */
  cloth_rebase?(handle: number, qx: number, qy: number, qz: number, qw: number, tx: number, ty: number, tz: number): void;
  cloth_node_mats_ptr(handle: number): number;
  cloth_set_external_capsules(handle: number, count: number): number;
  cloth_step(handle: number, dt: number): void;
  cloth_deform_meshes(handle: number): void;
  cloth_bone_out_ptr(handle: number): number;
  cloth_mesh_out_ptr(handle: number, meshIdx: number, targetIdx: number): number;
  cloth_mesh_out_len(handle: number, meshIdx: number, targetIdx: number): number;
  cloth_particles_snapshot(handle: number, isMesh: number, simIdx: number): number;
  cloth_snap_f32_ptr(handle: number): number;
  cloth_snap_fixed_ptr(handle: number): number;
}

let wasm: ClothExports | null = null;
let loading: Promise<boolean> | null = null;
/** A call trapped: nothing calls into the module again. */
let dead = false;
/** How long a cloth JSON waits for the module before its costume goes on with the TS solver. */
const LOAD_TIMEOUT_MS = 8000;

/** `?cloth=ts`: the TS solver (cloth.ts), for comparing the two. Read as the page loads (the live viewer's cast rewrites the address). */
const tsAsked = typeof location !== "undefined" && new URLSearchParams(location.search).get("cloth") === "ts";

/** Start the solver from the module's bytes (loadClothWasm's fetch, or a file in Node). */
export async function initClothWasm(bytes: BufferSource): Promise<void> {
  const { instance } = await WebAssembly.instantiate(bytes);
  wasm = instance.exports as unknown as ClothExports;
}

/**
 * Fetch and start the solver once; true when it's ready, false after LOAD_TIMEOUT_MS (it may still arrive, for later
 * costumes) or if it can't load. Never rejects.
 */
export function loadClothWasm(): Promise<boolean> {
  if (!loading) {
    loading = (async () => {
      if (tsAsked || typeof WebAssembly === "undefined" || typeof fetch === "undefined") return false;
      const r = await fetch(new URL("./clothWasm.wasm", import.meta.url));
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      await initClothWasm(await r.arrayBuffer());
      return true;
    })().catch((e) => {
      console.warn("[cloth] the WASM solver didn't load, using the TS one", e);
      return false;
    });
  }
  return Promise.race([loading, new Promise<boolean>((r) => setTimeout(() => r(false), LOAD_TIMEOUT_MS))]);
}

/** Whether createCostumeCloth builds MagicaCloth on the WASM solver now. */
export function clothWasmReady(): boolean {
  return wasm !== null && !dead;
}

/** A call into the module threw: a trap leaves it unusable (new cloths go to the TS solver), anything else is passed on. */
function trapped(e: unknown): void {
  if (!(e instanceof WebAssembly.RuntimeError)) throw e;
  if (!dead) console.warn("[cloth] the WASM solver failed; new costumes use the TS one", e);
  dead = true;
}

/** Fresh views: any allocation may grow the memory and detach the old ones. */
const f32At = (ptr: number, n: number) => new Float32Array(wasm!.memory.buffer, ptr, n);
const i32At = (ptr: number, n: number) => new Int32Array(wasm!.memory.buffer, ptr, n);
const u8At = (ptr: number, n: number) => new Uint8Array(wasm!.memory.buffer, ptr, n);

const handles = typeof FinalizationRegistry === "function"
  ? new FinalizationRegistry<number>((h) => { if (!dead) wasm?.cloth_destroy(h); })
  : null;

// ---- The setup buffers (rust/cloth-wasm/src/cloth/config.rs reads them in this order) -------------

class ClothInitBuilder {
  private readonly f: number[] = [];
  private readonly i: number[] = [];

  writeI32(v: number): void {
    this.i.push(v | 0);
  }

  writeBool(b: boolean): void {
    this.i.push(b ? 1 : 0);
  }

  writeF32(v: number): void {
    this.f.push(v);
  }

  /** NaN for a missing value. */
  writeOptF32(v: number | null | undefined): void {
    this.f.push(v ?? Number.NaN);
  }

  writeVec3(x: number, y: number, z: number): void {
    this.f.push(x, y, z);
  }

  writeQuat(x: number, y: number, z: number, w: number): void {
    this.f.push(x, y, z, w);
  }

  /** The length (i32), then the values. */
  writeF32Array(arr: ArrayLike<number> | undefined): void {
    const n = arr?.length ?? 0;
    this.i.push(n);
    for (let k = 0; k < n; k++) this.f.push(arr![k]);
  }

  writeI32Array(arr: ArrayLike<number> | undefined): void {
    const n = arr?.length ?? 0;
    this.i.push(n);
    for (let k = 0; k < n; k++) this.i.push(arr![k] | 0);
  }

  writeCurve(p: CurveParam | undefined): void {
    this.f.push(p?.v ?? 0);
    this.writeF32Array(p?.c);
  }

  writeCollider(nodeIdx: number, c: MagicaColliderJson, isLeg: boolean): void {
    this.writeI32(nodeIdx);
    this.writeI32(c.type === "sphere" ? 0 : c.type === "capsule" ? 1 : 2);
    this.writeBool(c.enabled);
    this.writeVec3(c.center[0], c.center[1], c.center[2]);
    this.writeVec3(c.size[0], c.size[1], c.size[2]);
    this.writeI32(c.direction ?? 1);
    this.writeBool(Boolean(c.reverseDirection));
    this.writeBool(Boolean(c.radiusSeparation));
    this.writeBool(c.alignedOnCenter !== false);
    this.writeBool(isLeg);
  }

  writeComponentConfig(cfg: MagicaClothComponentJson): void {
    this.writeI32(cfg.connectionMode);
    this.writeF32(cfg.rotationalInterpolation);
    this.writeF32(cfg.rootRotation);
    this.writeF32(cfg.animationPoseRatio);
    this.writeF32(cfg.blendWeight);
    this.writeF32(cfg.gravity);
    this.writeVec3(cfg.gravityDirection[0], cfg.gravityDirection[1], cfg.gravityDirection[2]);
    this.writeF32(cfg.gravityFalloff);
    this.writeCurve(cfg.damping);
    this.writeCurve(cfg.radius);

    this.writeF32(cfg.inertia.world);
    this.writeF32(cfg.inertia.local);
    this.writeF32(cfg.inertia.depth);
    this.writeF32(cfg.inertia.centrifugal);
    this.writeOptF32(cfg.inertia.moveLimit);
    this.writeOptF32(cfg.inertia.rotLimit);
    this.writeOptF32(cfg.inertia.particleLimit);
    this.writeI32(cfg.inertia.teleportMode);
    this.writeF32(cfg.inertia.teleportDistance);
    this.writeF32(cfg.inertia.teleportRotation);
    this.writeOptF32(cfg.inertia.smoothing);

    this.writeI32(cfg.normalAxis ?? -1);
    this.writeOptF32(cfg.stabilizationTime);
    this.writeCurve(cfg.distance.stiffness);
    this.writeF32(cfg.tether.compression);
    this.writeF32(cfg.bending.stiffness);

    this.writeBool(cfg.angleRestoration.enabled);
    this.writeCurve(cfg.angleRestoration.stiffness);
    this.writeF32(cfg.angleRestoration.velocityAttenuation);
    this.writeF32(cfg.angleRestoration.gravityFalloff);

    this.writeBool(cfg.angleLimit.enabled);
    this.writeCurve(cfg.angleLimit.limitAngle);
    this.writeF32(cfg.angleLimit.stiffness);

    this.writeBool(cfg.motion.useMaxDistance);
    this.writeCurve(cfg.motion.maxDistance);
    this.writeBool(cfg.motion.useBackstop);
    this.writeF32(cfg.motion.backstopRadius);
    this.writeCurve(cfg.motion.backstopDistance);
    this.writeF32(cfg.motion.stiffness);

    this.writeI32(cfg.collision.mode);
    this.writeF32(cfg.collision.friction);
    this.writeI32(cfg.normalAlignment?.mode ?? 0);
  }

  writeSelection(cfg: MagicaClothComponentJson): void {
    const sel = cfg.selection;
    this.writeBool(Boolean(sel));
    if (!sel) return;
    this.writeF32(sel.maxConnectionDistance);
    this.writeF32Array(sel.positions);
    this.writeI32Array(sel.attributes);
  }

  writeProxy(cfg: MagicaClothComponentJson): void {
    const px = cfg.proxy;
    this.writeBool(Boolean(px));
    if (!px) return;
    this.writeF32Array(px.pos);
    this.writeI32Array(px.attr);
    this.writeI32Array(px.parent);
    this.writeF32Array(px.depth);
    this.writeI32Array(px.root);
    this.writeI32Array(px.tri);
    this.writeI32Array(px.edges);
    this.writeI32Array(px.baseLine.start);
    this.writeI32Array(px.baseLine.count);
    this.writeI32Array(px.baseLine.data);
    this.writeI32Array(px.distance.index);
    this.writeI32Array(px.distance.data);
    this.writeF32Array(px.distance.dist);
    this.writeI32Array(px.bending.pairs);
    this.writeF32Array(px.bending.rest);
    this.writeI32Array(px.bending.sign);
    this.writeF32Array(px.v2t);
    this.writeF32Array(px.nadj);
    this.writeF32Array(px.uv);
    this.writeI32Array(px.vtri?.index);
    this.writeI32Array(px.vtri?.data);
    this.writeF32Array(px.nor);
  }

  /** The solver instance for these buffers (throws if the solver can't read them). */
  create(nodeCount: number, totalBones: number): WasmCloth {
    const w = wasm!;
    const fLen = this.f.length, iLen = this.i.length;
    const fPtr = fLen ? w.wasm_alloc(fLen * 4) >>> 0 : 0;
    const iPtr = iLen ? w.wasm_alloc(iLen * 4) >>> 0 : 0;
    try {
      if ((fLen && !fPtr) || (iLen && !iPtr)) throw new Error("[cloth] WASM allocation failed");
      if (fLen) f32At(fPtr, fLen).set(this.f);
      if (iLen) i32At(iPtr, iLen).set(this.i);
      let handle = 0;
      try {
        handle = w.cloth_create(fPtr, fLen, iPtr, iLen);
      } catch (e) {
        trapped(e);
      }
      if (handle === 0) throw new Error("[cloth] the WASM solver couldn't read the cloth");
      return new WasmCloth(handle, nodeCount, totalBones);
    } finally {
      if (!dead && iPtr) w.wasm_dealloc(iPtr, iLen * 4);
      if (!dead && fPtr) w.wasm_dealloc(fPtr, fLen * 4);
    }
  }
}

// ---- One costume's solver instance ---------------------------------------------------------------

class WasmCloth {
  private handle: number;

  constructor(handle: number, readonly nodeCount: number, readonly totalBones: number) {
    this.handle = handle;
    handles?.register(this, handle, this);
  }

  get alive(): boolean {
    return this.handle !== 0 && !dead;
  }

  /** The tracked nodes' world matrices (16 each), which the solver reads in step. */
  nodeMats(): Float32Array {
    const ptr = this.alive ? wasm!.cloth_node_mats_ptr(this.handle) : 0;
    return ptr ? f32At(ptr, this.nodeCount * 16) : new Float32Array(0);
  }

  setExternalCapsules(caps: readonly ExternalCapsuleCollider[] | undefined): void {
    if (!this.alive) return;
    const n = caps?.length ?? 0;
    const ptr = wasm!.cloth_set_external_capsules(this.handle, n);
    if (!n || !ptr) return;
    const buf = f32At(ptr, n * 8);
    for (let k = 0; k < n; k++) {
      const c = caps![k], o = k * 8;
      buf[o] = c.a.x; buf[o + 1] = c.a.y; buf[o + 2] = c.a.z;
      buf[o + 3] = c.b.x; buf[o + 4] = c.b.y; buf[o + 5] = c.b.z;
      buf[o + 6] = c.rA; buf[o + 7] = c.rB;
    }
  }

  step(dt: number): void {
    if (this.alive) wasm!.cloth_step(this.handle, dt);
  }

  /** Skin the vertex cloths again with the bones as the bone cloths left them. */
  deformMeshes(): void {
    if (this.alive) wasm!.cloth_deform_meshes(this.handle);
  }

  /** 8 per bone: local position, local rotation, and a flag for which of them to write (BoneOut in cloth.rs). */
  boneOut(): Float32Array {
    const ptr = this.alive && this.totalBones ? wasm!.cloth_bone_out_ptr(this.handle) : 0;
    return ptr ? f32At(ptr, this.totalBones * 8) : new Float32Array(0);
  }

  /** A vertex cloth target's local positions, the whole `position` attribute. */
  meshOut(meshIdx: number, targetIdx: number): Float32Array {
    if (!this.alive) return new Float32Array(0);
    const len = wasm!.cloth_mesh_out_len(this.handle, meshIdx, targetIdx);
    const ptr = len ? wasm!.cloth_mesh_out_ptr(this.handle, meshIdx, targetIdx) : 0;
    return ptr ? f32At(ptr, len) : new Float32Array(0);
  }

  particles(isMesh: boolean, simIdx: number): Omit<ClothParticles, "cloth" | "bones"> {
    const n = this.alive ? wasm!.cloth_particles_snapshot(this.handle, isMesh ? 1 : 0, simIdx) : 0;
    const fPtr = n ? wasm!.cloth_snap_f32_ptr(this.handle) : 0;
    const uPtr = n ? wasm!.cloth_snap_fixed_ptr(this.handle) : 0;
    if (!fPtr || !uPtr) {
      return { pos: new Float32Array(0), base: new Float32Array(0), baseRot: new Float32Array(0), baseNormal: new Float32Array(0), fixed: new Uint8Array(0) };
    }
    const all = f32At(fPtr, n * 13), p3 = n * 3, p4 = n * 4;
    return {
      pos: all.slice(0, p3),
      base: all.slice(p3, p3 * 2),
      baseRot: all.slice(p3 * 2, p3 * 2 + p4),
      baseNormal: all.slice(p3 * 2 + p4, p3 * 3 + p4),
      fixed: u8At(uPtr, n).slice(),
    };
  }

  reset(): void {
    if (this.alive) wasm!.cloth_reset(this.handle);
  }

  /** ClothSim::rebase; false where the module has no such call. */
  rebase(rot: THREE.Quaternion, move: THREE.Vector3): boolean {
    if (!this.alive || !wasm!.cloth_rebase) return false;
    wasm!.cloth_rebase(this.handle, rot.x, rot.y, rot.z, rot.w, move.x, move.y, move.z);
    return true;
  }

  destroy(): void {
    if (!this.handle) return;
    handles?.unregister(this);
    if (!dead) wasm!.cloth_destroy(this.handle);
    this.handle = 0;
  }
}

// ---- A costume's MagicaCloth on the solver -------------------------------------------------------

/** cloth.ts's RotationConstraints. */
export interface ClothConstraints {
  apply(): void;
  restore(): void;
  addRest(out: ClothRestPose): void;
}

interface BoneEntry {
  node: THREE.Object3D;
  restLocalQ: THREE.Quaternion;
  restLocalPos: THREE.Vector3;
  boneParent: number;
  chainId: number;
  chainDepth: number;
  nodeIdx: number;
  parentNodeIdx: number;
  /** a chain root whose parent another (earlier) bone cloth moves */
  parentDrivenByEarlier: boolean;
}

interface BoneBinding {
  cfg: MagicaClothComponentJson;
  hostNode: THREE.Object3D;
  hostNodeIdx: number;
  colliderIndices: number[];
  chainCount: number;
  entries: BoneEntry[];
  rootNodes: THREE.Object3D[];
  /** its first bone in boneOut */
  outOffset: number;
  skinBoneNodeIndices: number[];
  alignNodeIdx: number;
  bodyScaleRatio: number;
}

interface MeshTarget {
  mesh: THREE.SkinnedMesh;
  meshNodeIdx: number;
  twins: THREE.Mesh[];
  origGeom: THREE.BufferGeometry;
  clonedGeom: THREE.BufferGeometry;
  posAttr: THREE.BufferAttribute;
  restPos: Float32Array;
  restNorm: Float32Array | null;
  skinIndices: Int32Array;
  skinWeights: Float32Array;
  skeletonBoneNodeIndices: number[];
  boneInvBindMats: Float32Array;
}

interface MeshBinding {
  cfg: MagicaClothComponentJson;
  hostNode: THREE.Object3D;
  hostNodeIdx: number;
  colliderIndices: number[];
  skinBoneNodeIndices: number[];
  alignNodeIdx: number;
  bodyScaleRatio: number;
  particleCount: number;
  targets: MeshTarget[];
}

const _m = new THREE.Matrix4();
const _mB = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();

function meshParticleCount(cfg: MagicaClothComponentJson): number {
  let n = 0;
  if (cfg.proxy) {
    const nv = Math.floor(cfg.proxy.pos.length / 3);
    for (let v = 0; v < nv; v++) if (cfg.proxy.attr[v]) n++;
  } else if (cfg.selection) {
    const sa = cfg.selection.attributes, sp = cfg.selection.positions;
    for (let i = 0; i < sa.length && i * 3 + 2 < sp.length; i++) if (sa[i] === 1 || sa[i] === 2) n++;
  }
  return n;
}

/** The first `size` components of each of an attribute's first `count` items, packed. */
function packed<T extends Float32Array | Int32Array>(attr: THREE.BufferAttribute, count: number, size: number, out: T): T {
  for (let v = 0; v < count; v++) {
    out[v * size] = attr.getX(v);
    out[v * size + 1] = attr.getY(v);
    out[v * size + 2] = attr.getZ(v);
    if (size === 4) out[v * size + 3] = attr.getW(v);
  }
  return out;
}

/**
 * createCostumeCloth's MagicaCloth part on the WASM solver (call when clothWasmReady()); null when the costume has no
 * cloth the solver runs and no constraints.
 */
export function createMagicaClothWasm(
  model: THREE.Object3D,
  json: MagicaClothJson,
  resolve: (path: string) => THREE.Object3D | null,
  opts: CostumeClothOptions,
  constraints: ClothConstraints | null,
): CostumeCloth | null {
  model.updateMatrixWorld(true);

  // the nodes whose world matrices the solver reads, by index
  const trackedNodes: THREE.Object3D[] = [];
  const nodeIndex = new Map<THREE.Object3D, number>();
  const track = (o: THREE.Object3D): number => {
    let i = nodeIndex.get(o);
    if (i === undefined) {
      i = trackedNodes.length;
      trackedNodes.push(o);
      nodeIndex.set(o, i);
    }
    return i;
  };
  const modelNodeIdx = track(model);

  // seatedDrape (the character viewer's): the legs, so leg colliders can be told apart
  let drape: { hips: number; neck: number; lUp: number; lKnee: number; rUp: number; rKnee: number; legRoots: THREE.Object3D[] } | null = null;
  if (opts.seatedDrape) {
    let hips: THREE.Object3D | null = null, neck: THREE.Object3D | null = null;
    model.traverse((o) => {
      if (!hips && /_Hips$/.test(o.name)) hips = o;
      if (!neck && /_Neck$/.test(o.name)) neck = o;
    });
    const legs = findLegs(model);
    if (hips && neck && legs) {
      drape = {
        hips: track(hips), neck: track(neck),
        lUp: track(legs[0].up), lKnee: track(legs[0].knee), rUp: track(legs[1].up), rKnee: track(legs[1].knee),
        legRoots: [legs[0].up, legs[0].knee, legs[1].up, legs[1].knee],
      };
    }
  }

  // the enabled colliders; colIndex maps the JSON's index to theirs (-1: not there)
  const colliders: { nodeIdx: number; data: MagicaColliderJson; isLeg: boolean }[] = [];
  const colIndex = json.colliders.map((c) => {
    const node = resolve(c.path);
    if (!node || !c.enabled) return -1;
    colliders.push({ nodeIdx: track(node), data: c, isLeg: drape ? inSubtree(node, drape.legRoots) : false });
    return colliders.length - 1;
  });

  const boneBindings: BoneBinding[] = [];
  const meshBindings: MeshBinding[] = [];
  const createdTargets: MeshTarget[] = [];
  const earlierBoneRoots: THREE.Object3D[] = [];
  let totalBones = 0;
  let sim: WasmCloth | null = null;

  try {
    for (const cl of json.cloths) {
      const hostNode = resolve(cl.path) ?? model;
      const hostNodeIdx = track(hostNode);
      const colliderIndices = cl.collision.colliders.map((i) => colIndex[i] ?? -1).filter((i) => i >= 0);
      const skinBoneNodeIndices = (cl.customSkinning ?? [])
        .map((p) => resolve(p)).filter((o): o is THREE.Object3D => o !== null).map(track);
      const alignNode = cl.normalAlignment?.transform ? resolve(cl.normalAlignment.transform) : null;
      const alignNodeIdx = alignNode ? track(alignNode) : -1;

      if (cl.type === "bone") {
        const roots = (cl.roots ?? []).map((r) => resolve(r));
        if (!roots.some((o) => o !== null)) continue;
        const entries: BoneEntry[] = [];
        const rootNodes: THREE.Object3D[] = [];
        const visit = (node: THREE.Object3D, boneParent: number, chainId: number, depth: number) => {
          const idx = entries.length;
          entries.push({
            node,
            restLocalQ: node.quaternion.clone(),
            restLocalPos: node.position.clone(),
            boneParent,
            chainId,
            chainDepth: depth,
            nodeIdx: track(node),
            parentNodeIdx: node.parent ? track(node.parent) : -1,
            parentDrivenByEarlier: Boolean(node.parent && boneParent < 0 && inSubtree(node.parent, earlierBoneRoots)),
          });
          for (const ch of node.children) {
            if (!isSyntheticTwin(ch) && !/^Extension_/.test(origNameOf(ch))) visit(ch, idx, chainId, depth + 1);
          }
        };
        roots.forEach((rn, ci) => {
          if (!rn) return;
          rootNodes.push(rn);
          visit(rn, -1, ci, 0);
        });
        boneBindings.push({
          cfg: cl, hostNode, hostNodeIdx, colliderIndices, chainCount: roots.length, entries, rootNodes,
          outOffset: totalBones, skinBoneNodeIndices, alignNodeIdx, bodyScaleRatio: bodyScaleAt(entries[0]?.node, model),
        });
        totalBones += entries.length;
        earlierBoneRoots.push(...rootNodes);
      } else if (cl.type === "mesh") {
        // cloth.ts's test, so both solvers build the same cloths (a selection cloth the solver can't read then fails the
        // costume over to the TS solver: createCostumeCloth)
        if (cl.proxy ? cl.proxy.attr.filter(Boolean).length < 3 : (cl.selection?.positions.length ?? 0) < 3) continue;
        const particleCount = meshParticleCount(cl);
        const meshes: THREE.SkinnedMesh[] = [];
        for (const rp of cl.renderers ?? []) {
          const node = resolve(rp);
          if (node) meshes.push(...collectSkinnedMeshes(node));
        }
        if (meshes.length === 0) continue;
        const targets = meshes.map((mesh, mi): MeshTarget => {
          mesh.updateMatrixWorld(true);
          const shared = mesh.geometry;
          const origGeom = (shared.userData.clothRestGeometry as THREE.BufferGeometry | undefined) ?? shared;
          const clonedGeom = clothGeometry(origGeom);
          // the outline and depth twins draw the same geometry: they take the copy too
          const twins: THREE.Mesh[] = [];
          for (const sib of mesh.parent?.children ?? []) {
            if (sib !== mesh && (sib as THREE.Mesh).isMesh && (sib as THREE.Mesh).geometry === shared) {
              (sib as THREE.Mesh).geometry = clonedGeom;
              twins.push(sib as THREE.Mesh);
            }
          }
          mesh.geometry = clonedGeom;
          const vc = origGeom.getAttribute("position").count;
          const normal = origGeom.getAttribute("normal") as THREE.BufferAttribute | undefined;
          const bones = mesh.skeleton.bones, invs = mesh.skeleton.boneInverses;
          const boneInvBindMats = new Float32Array(bones.length * 16);
          bones.forEach((_, b) => boneInvBindMats.set(_m.multiplyMatrices(invs[b], mesh.bindMatrix).elements, b * 16));
          const skeletonBoneNodeIndices = bones.map(track); // (before the mesh's own: the order the solver was checked with)
          const t: MeshTarget = {
            mesh,
            meshNodeIdx: track(mesh),
            twins,
            origGeom,
            clonedGeom,
            posAttr: clonedGeom.getAttribute("position") as THREE.BufferAttribute,
            restPos: new Float32Array(origGeom.getAttribute("position").array as Float32Array),
            restNorm: mi === 0 && normal ? packed(normal, vc, 3, new Float32Array(vc * 3)) : null,
            skinIndices: packed(clonedGeom.getAttribute("skinIndex") as THREE.BufferAttribute, vc, 4, new Int32Array(vc * 4)),
            skinWeights: packed(clonedGeom.getAttribute("skinWeight") as THREE.BufferAttribute, vc, 4, new Float32Array(vc * 4)),
            skeletonBoneNodeIndices,
            boneInvBindMats,
          };
          createdTargets.push(t);
          return t;
        });
        meshBindings.push({
          cfg: cl, hostNode, hostNodeIdx, colliderIndices, skinBoneNodeIndices, alignNodeIdx,
          bodyScaleRatio: bodyScaleAt(hostNode, model), particleCount, targets,
        });
      }
    }

    if (boneBindings.length === 0 && meshBindings.length === 0 && !constraints) return null;

    if (boneBindings.length > 0 || meshBindings.length > 0) {
      const b = new ClothInitBuilder();
      b.writeI32(trackedNodes.length);
      b.writeI32(modelNodeIdx);
      const initMats = new Float32Array(trackedNodes.length * 16);
      trackedNodes.forEach((n, i) => initMats.set(n.matrixWorld.elements, i * 16));
      b.writeF32Array(initMats);

      b.writeI32(colliders.length);
      for (const c of colliders) b.writeCollider(c.nodeIdx, c.data, c.isLeg);

      b.writeI32(boneBindings.length);
      for (const bb of boneBindings) {
        b.writeComponentConfig(bb.cfg);
        b.writeI32(bb.hostNodeIdx);
        b.writeF32(bb.bodyScaleRatio);
        b.writeI32Array(bb.colliderIndices);
        b.writeI32(bb.chainCount);
        b.writeI32(bb.entries.length);
        for (const e of bb.entries) {
          b.writeI32(e.nodeIdx);
          b.writeI32(e.parentNodeIdx);
          b.writeI32(e.boneParent);
          b.writeI32(e.chainId);
          b.writeI32(e.chainDepth);
          b.writeVec3(e.restLocalPos.x, e.restLocalPos.y, e.restLocalPos.z);
          b.writeQuat(e.restLocalQ.x, e.restLocalQ.y, e.restLocalQ.z, e.restLocalQ.w);
          b.writeBool(e.parentDrivenByEarlier);
        }
        b.writeI32Array(bb.skinBoneNodeIndices);
        b.writeI32(bb.alignNodeIdx);
        b.writeSelection(bb.cfg);
        b.writeProxy(bb.cfg);
      }

      b.writeI32(meshBindings.length);
      for (const mb of meshBindings) {
        b.writeComponentConfig(mb.cfg);
        b.writeI32(mb.hostNodeIdx);
        b.writeF32(mb.bodyScaleRatio);
        b.writeI32Array(mb.colliderIndices);
        b.writeI32Array(mb.skinBoneNodeIndices);
        b.writeI32(mb.alignNodeIdx);
        b.writeSelection(mb.cfg);
        b.writeProxy(mb.cfg);
        b.writeI32(mb.targets.length);
        for (const t of mb.targets) {
          b.writeI32(t.meshNodeIdx);
          b.writeI32(t.restPos.length / 3);
          b.writeI32Array(t.skeletonBoneNodeIndices);
          b.writeF32Array(t.boneInvBindMats);
          b.writeF32Array(t.restPos);
          b.writeF32Array(t.restNorm ?? undefined);
          b.writeI32Array(t.skinIndices);
          b.writeF32Array(t.skinWeights);
        }
      }

      b.writeBool(Boolean(drape && meshBindings.length > 0));
      if (drape && meshBindings.length > 0) {
        for (const i of [drape.hips, drape.neck, drape.lUp, drape.lKnee, drape.rUp, drape.rKnee]) b.writeI32(i);
      }
      sim = b.create(trackedNodes.length, totalBones);
    }
  } catch (err) {
    for (const t of createdTargets.reverse()) {
      t.mesh.geometry = t.origGeom;
      for (const tw of t.twins) tw.geometry = t.origGeom;
      releaseClothGeometry(t.clonedGeom);
    }
    throw err;
  }

  // the skeleton bones the vertex cloths skin with, sent again after the bone cloths have moved some of them
  const meshBoneNodes = boneBindings.length > 0
    ? [...new Set(meshBindings.flatMap((mb) => mb.targets.flatMap((t) => t.skeletonBoneNodeIndices)))]
    : [];

  const restoreBoneRest = () => {
    for (const bb of boneBindings) {
      for (const e of bb.entries) {
        e.node.quaternion.copy(e.restLocalQ);
        e.node.position.copy(e.restLocalPos);
      }
    }
  };

  const applyBones = (s: WasmCloth) => {
    const out = s.boneOut();
    if (out.length < totalBones * 8) return;
    for (const bb of boneBindings) {
      for (let i = 0; i < bb.entries.length; i++) {
        const o = (bb.outOffset + i) * 8;
        const flag = out[o + 7];
        const node = bb.entries[i].node, parent = node.parent;
        if (flag === 0 || !parent) continue;
        if (flag === 1) {
          node.quaternion.set(out[o + 3], out[o + 4], out[o + 5], out[o + 6]);
        } else if (flag === 2) {
          node.position.set(out[o], out[o + 1], out[o + 2]);
          node.quaternion.set(out[o + 3], out[o + 4], out[o + 5], out[o + 6]);
        } else {
          // a chain root under another cloth's bone: world values, put in its parent's space as that cloth left it
          if (flag === 4) node.position.copy(_v.set(out[o], out[o + 1], out[o + 2]).applyMatrix4(_m.copy(parent.matrixWorld).invert()));
          _q.setFromRotationMatrix(_mB.extractRotation(parent.matrixWorld)).invert();
          node.quaternion.set(out[o + 3], out[o + 4], out[o + 5], out[o + 6]).premultiply(_q);
        }
        node.updateMatrix();
        node.matrixWorld.multiplyMatrices(parent.matrixWorld, node.matrix);
      }
      for (const rn of bb.rootNodes) rn.updateMatrixWorld(true);
    }
  };

  const restoreMeshes = () => {
    for (const mb of meshBindings) {
      for (const t of mb.targets) {
        (t.posAttr.array as Float32Array).set(t.restPos);
        t.posAttr.needsUpdate = true;
      }
    }
  };

  const applyMeshes = (s: WasmCloth) => {
    meshBindings.forEach((mb, mi) => mb.targets.forEach((t, ti) => {
      const src = s.meshOut(mi, ti);
      if (src.length === 0) return;
      (t.posAttr.array as Float32Array).set(src);
      t.posAttr.needsUpdate = true;
    }));
  };

  return {
    system: "magica2",
    particles() {
      if (!sim?.alive) return [];
      return [
        ...boneBindings.map((bb, bi) => ({ cloth: bb.hostNode.name, ...sim!.particles(false, bi), bones: bb.entries.map((e) => origNameOf(e.node)) })),
        ...meshBindings.map((mb, mi) => ({ cloth: mb.hostNode.name, ...sim!.particles(true, mi) })),
      ];
    },
    stats: {
      chains: boneBindings.length,
      particles: totalBones + meshBindings.reduce((s, mb) => s + mb.particleCount, 0),
      meshes: meshBindings.length,
      colliders: colliders.length,
    },
    reset() {
      try {
        sim?.reset();
      } catch (e) {
        trapped(e);
      }
      restoreMeshes();
    },
    rebase(rot, move) {
      try {
        if (sim?.rebase(rot, move)) return;
        sim?.reset(); // (a module built before cloth_rebase: it starts again from rest, as before)
      } catch (e) {
        trapped(e);
      }
      restoreMeshes();
    },
    update(dt, extraColliders) {
      restoreBoneRest();
      model.updateMatrixWorld(true);
      constraints?.apply();
      if (!sim?.alive) return;
      try {
        sim.setExternalCapsules(extraColliders);
        const mats = sim.nodeMats();
        if (mats.length < trackedNodes.length * 16) return;
        for (let i = 0; i < trackedNodes.length; i++) mats.set(trackedNodes[i].matrixWorld.elements, i * 16);
        sim.step(dt);
        if (boneBindings.length > 0) {
          applyBones(sim);
          if (meshBindings.length > 0) {
            const after = sim.nodeMats();
            for (const ni of meshBoneNodes) after.set(trackedNodes[ni].matrixWorld.elements, ni * 16);
            sim.deformMeshes();
          }
        }
        if (meshBindings.length > 0) applyMeshes(sim);
      } catch (e) {
        trapped(e);
        // the costume goes on at its animated pose
        restoreBoneRest();
        restoreMeshes();
      }
    },
    pose() {
      restoreBoneRest();
      constraints?.apply();
    },
    dispose() {
      restoreBoneRest();
      for (const mb of meshBindings) {
        for (const t of mb.targets) {
          t.mesh.geometry = t.origGeom;
          for (const tw of t.twins) tw.geometry = t.origGeom;
          releaseClothGeometry(t.clonedGeom);
        }
      }
      constraints?.restore();
      sim?.destroy();
    },
    restPose() {
      const out: ClothRestPose = new Map();
      constraints?.addRest(out);
      for (const bb of boneBindings) {
        for (const e of bb.entries) out.set(e.node, { quaternion: e.restLocalQ.clone(), position: e.restLocalPos.clone() });
      }
      return out;
    },
  };
}
