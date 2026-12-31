/**
 * Headless Node verification & Unity oracle comparison for `src/engine/cloth.ts` and
 * `src/engine/castSwap/utjSpringBone.ts`.
 *
 * Rebuilds a costume GLB's node tree + SkinnedMeshes (positions, normals, skinIndex, skinWeight,
 * inverseBindMatrices) without WebGL, then runs `createCostumeCloth` on:
 *   - `oracle <costumeId> <oracle.json> [--no-sim]` : replays Unity PlayMode oracle poses, cm error per phase
 *     (ClothOracleProbe's scripted motion, or ClothMotionOracleProbe's recorded pose of a game motion; then also the
 *     skirt's flutter, mean vertex motion per frame, ours and Unity's). Environment:
 *       COSTUME_DIR       costume GLBs (default public/assets/3d/costume)
 *       ORACLE_STEP=n     replay every nth frame (a lower frame rate); ORACLE_JITTER=1 skips 0-5 frames at random
 *       ORACLE_ROOT=<file, json {pos, quat}>  place the model in the world like the reader's rootGroup (for the
 *                         flutter: positions are then off by the placement; ORACLE_ROOT_FIRST=1 places it before the build)
 *       ORACLE_POSE_OVERRIDE=<file, json {pose: {name: [p, q]}}> [ORACLE_OVERRIDE_FILTER=regex]  hold that pose from the
 *                         motion's first frame (bisecting pose differences)
 *       ORACLE_DUMP_LAST=<file> [ORACLE_DUMP_FRAME=f]  write our and Unity's skirt vertices (and every one of ours, `all`)
 *                         and SP bones at the last (or f-th) frame
 *       ORACLE_FRAMES=a-b   RMS and worst distance per frame for frames a to b (the first frames after the reset)
 *       ORACLE_SP_DETAIL=1  RMS per SP chain and phase
 *       ORACLE_SP_ALL=1     every SP bone the capture has, not just hair, skirts, ties and ribbons by name (foot ribbons `*Rbn`,
 *                         sleeves, headwear)
 *       ORACLE_DRAPE=1    build the cloth with the character viewer's seatedDrape (an approved exception, not the game's)
 *       ORACLE_ABLATE=restore,limit,bend,collide,backstop,gravity,friction [ORACLE_ABLATE_TARGET=<cloth>]  switch those off on
 *                         one cloth (`Skirt` or a full `Extension_*` name), paired with the probe's HASU_ORACLE_ABLATE
 *   - `smoke <costumeId> ...`            : runs rest -> sway+kick -> settle -> teleport check
 *   - `rebase <costumeId> ...`           : two copies sway alike; mid-swing one's world is turned and moved under it and
 *                                          its cloth rebased (CostumeCloth.rebase): its cloth bones and vertex-cloth
 *                                          vertices (each in its own frame) must go on as the other's, at float32's
 *                                          rounding for the first 5 frames; also shown: a copy moved without a rebase
 *                                          (starts again from rest) and one there from the start (rounding's baseline:
 *                                          a contact later can turn it into degrees). REBASE_TRACE=1 prints per frame
 * CLOTH_WASM=<clothWasm.wasm> runs MagicaCloth on the WASM solver (src/engine/clothWasm.ts) instead of cloth.ts's.
 *
 * Run:
 *   node_modules/.bin/esbuild scripts/cloth_check.ts --bundle --platform=node --format=esm \
 *     --outfile=/tmp/cloth_check.mjs && node /tmp/cloth_check.mjs <cmd> ...
 */
import * as fs from "node:fs";
import * as path from "node:path";
import * as THREE from "three";
import { createCostumeCloth, type CostumeClothJson } from "../src/engine/cloth";
import { initClothWasm } from "../src/engine/clothWasm";

function readAccessor(gltf: any, bin: Buffer, accIdx: number): Float32Array | Uint16Array | Uint8Array {
  const acc = gltf.accessors[accIdx];
  const bv = gltf.bufferViews[acc.bufferView];
  const byteOffset = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const comps = ({ SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 } as Record<string, number>)[acc.type];
  const count = acc.count * comps;
  if (acc.componentType === 5126) {
    return new Float32Array(bin.buffer, bin.byteOffset + byteOffset, count).slice();
  }
  if (acc.componentType === 5123) {
    return new Uint16Array(bin.buffer, bin.byteOffset + byteOffset, count).slice();
  }
  if (acc.componentType === 5121) {
    return new Uint8Array(bin.buffer, bin.byteOffset + byteOffset, count).slice();
  }
  throw new Error(`unsupported componentType ${acc.componentType}`);
}

function loadGlbRig(file: string): { model: THREE.Group; nodes: THREE.Object3D[] } {
  const b = fs.readFileSync(file);
  const jsonLen = b.readUInt32LE(12);
  const gltf = JSON.parse(b.subarray(20, 20 + jsonLen).toString("utf8"));
  const binLen = b.readUInt32LE(20 + jsonLen);
  const bin = b.subarray(28 + jsonLen, 28 + jsonLen + binLen);

  // First pass: create Object3D / Bone / SkinnedMesh nodes
  const isJoint = new Set<number>();
  for (const skin of gltf.skins ?? []) {
    for (const j of skin.joints) isJoint.add(j);
  }

  const nodes: THREE.Object3D[] = gltf.nodes.map((nd: any, idx: number) => {
    let o: THREE.Object3D;
    if (nd.mesh !== undefined && nd.skin !== undefined) {
      const m = gltf.meshes[nd.mesh];
      const prim = m.primitives[0];
      const geom = new THREE.BufferGeometry();
      const pos = readAccessor(gltf, bin, prim.attributes.POSITION) as Float32Array;
      geom.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      if (prim.attributes.NORMAL !== undefined) {
        geom.setAttribute("normal", new THREE.BufferAttribute(readAccessor(gltf, bin, prim.attributes.NORMAL) as Float32Array, 3));
      }
      if (prim.attributes.JOINTS_0 !== undefined) {
        geom.setAttribute("skinIndex", new THREE.BufferAttribute(readAccessor(gltf, bin, prim.attributes.JOINTS_0), 4));
      }
      if (prim.attributes.WEIGHTS_0 !== undefined) {
        geom.setAttribute("skinWeight", new THREE.BufferAttribute(readAccessor(gltf, bin, prim.attributes.WEIGHTS_0) as Float32Array, 4));
      }
      o = new THREE.SkinnedMesh(geom, new THREE.MeshBasicMaterial());
    } else if (isJoint.has(idx)) {
      o = new THREE.Bone();
    } else {
      o = new THREE.Object3D();
    }
    o.name = THREE.PropertyBinding.sanitizeNodeName(nd.name ?? "");
    o.userData.__origName = nd.name ?? "";
    if (nd.translation) o.position.fromArray(nd.translation);
    if (nd.rotation) o.quaternion.fromArray(nd.rotation);
    if (nd.scale) o.scale.fromArray(nd.scale);
    return o;
  });

  gltf.nodes.forEach((nd: any, i: number) => {
    for (const c of nd.children ?? []) nodes[i].add(nodes[c]);
  });

  const model = new THREE.Group();
  for (const r of gltf.scenes[0].nodes) model.add(nodes[r]);
  model.updateMatrixWorld(true);

  // Bind skeletons for SkinnedMeshes
  gltf.nodes.forEach((nd: any, i: number) => {
    if (nd.mesh !== undefined && nd.skin !== undefined) {
      const skin = gltf.skins[nd.skin];
      const bones = skin.joints.map((j: number) => nodes[j] as THREE.Bone);
      const ibms: THREE.Matrix4[] = [];
      if (skin.inverseBindMatrices !== undefined) {
        const arr = readAccessor(gltf, bin, skin.inverseBindMatrices) as Float32Array;
        for (let k = 0; k < bones.length; k++) {
          ibms.push(new THREE.Matrix4().fromArray(arr, k * 16));
        }
      }
      const sm = nodes[i] as THREE.SkinnedMesh;
      sm.bind(new THREE.Skeleton(bones, ibms), sm.matrixWorld.clone());
    }
  });

  return { model, nodes };
}

function findGlb(costumesDir: string, cid: string): string {
  const astc = path.join(costumesDir, cid, `${cid}_astc.glb`);
  if (fs.existsSync(astc)) return astc;
  const plain = path.join(costumesDir, cid, `${cid}.glb`);
  if (fs.existsSync(plain)) return plain;
  throw new Error(`GLB not found for ${cid} in ${costumesDir}`);
}

function evalSkinnedWorld(sm: THREE.SkinnedMesh, vIdx: number, out: THREE.Vector3): THREE.Vector3 {
  const pos = sm.geometry.getAttribute("position") as THREE.BufferAttribute;
  const ji = sm.geometry.getAttribute("skinIndex") as THREE.BufferAttribute;
  const jw = sm.geometry.getAttribute("skinWeight") as THREE.BufferAttribute;
  const lx = pos.getX(vIdx), ly = pos.getY(vIdx), lz = pos.getZ(vIdx);
  const js = [ji.getX(vIdx), ji.getY(vIdx), ji.getZ(vIdx), ji.getW(vIdx)];
  const ws = [jw.getX(vIdx), jw.getY(vIdx), jw.getZ(vIdx), jw.getW(vIdx)];
  let wx = 0, wy = 0, wz = 0;
  const m = new THREE.Matrix4();
  const v = new THREE.Vector3(lx, ly, lz);
  const tmp = new THREE.Vector3();
  for (let k = 0; k < 4; k++) {
    if (ws[k] <= 0) continue;
    m.multiplyMatrices(sm.skeleton.bones[js[k]].matrixWorld, sm.skeleton.boneInverses[js[k]]).multiply(sm.bindMatrix);
    tmp.copy(v).applyMatrix4(m);
    wx += tmp.x * ws[k]; wy += tmp.y * ws[k]; wz += tmp.z * ws[k];
  }
  return out.set(wx, wy, wz);
}

interface OraclePhaseStats { sp: number[]; sk: number[] }

/** RMS in cm of the samples in a phase (frames [a, b); `per` is indexed by capture frame, gaps allowed). */
function phaseRms(per: number[][], a: number, b: number): string {
  let s = 0, n = 0;
  for (let f = a; f < Math.min(b, per.length); f++) for (const d of per[f] ?? []) { s += d * d; n++; }
  return n ? (Math.sqrt(s / n) * 100).toFixed(2) : "-";
}

/**
 * Replay a Unity PlayMode capture (scripts/unity_cloth_export/ClothOracleProbe.cs) and report how far our
 * SP bones and skirt vertices land from Unity's, per phase of its scripted motion. `noSim` measures the baseline with the cloth left at the animated pose.
 */
function runOracle(costumesDir: string, clothDir: string, cid: string, oraclePath: string, noSim = false): OraclePhaseStats {
  const { model } = loadGlbRig(findGlb(costumesDir, cid));
  const clothJson: CostumeClothJson = JSON.parse(fs.readFileSync(path.join(clothDir, `${cid}_cloth.json`), "utf8"));
  // ORACLE_ABLATE=restore,limit,bend,collide,backstop,gravity [ORACLE_ABLATE_TARGET=Skirt]: switch those off on one
  // MagicaCloth cloth, paired with ClothMotionOracleProbe's HASU_ORACLE_ABLATE captures
  if (process.env.ORACLE_ABLATE && clothJson.system === "magica2") {
    const ab = new Set(process.env.ORACLE_ABLATE.split(","));
    const t0 = process.env.ORACLE_ABLATE_TARGET ?? "Skirt";
    const target = t0.startsWith("Extension_") ? t0 : "Extension_MagicaCloth_" + t0;
    for (const cl of clothJson.cloths) {
      if (cl.path.split("/").pop() !== target) continue;
      if (ab.has("restore")) cl.angleRestoration.enabled = false;
      if (ab.has("limit")) cl.angleLimit.enabled = false;
      if (ab.has("bend")) cl.bending.stiffness = 0;
      if (ab.has("collide")) cl.collision.mode = 0;
      if (ab.has("backstop")) cl.motion.useBackstop = false;
      if (ab.has("gravity")) cl.gravity = 0;
      if (ab.has("friction")) cl.collision.friction = 0;
    }
  }
  const oracle = JSON.parse(fs.readFileSync(oraclePath, "utf8"));
  // ORACLE_ROOT=<file {pos, quat}>: place the model in the world like the reader's rootGroup, after the cloth is built
  // as the reader builds it on the unplaced scene (ORACLE_ROOT_FIRST=1: before, bisecting build-pose dependence)
  const placeRoot = () => {
    const r = JSON.parse(fs.readFileSync(process.env.ORACLE_ROOT!, "utf8"));
    const root = new THREE.Group();
    root.position.fromArray(r.pos);
    root.quaternion.fromArray(r.quat);
    root.add(model);
    root.updateMatrixWorld(true);
  };
  const rootFirst = process.env.ORACLE_ROOT_FIRST === "1";
  if (process.env.ORACLE_ROOT && rootFirst) placeRoot();
  // ORACLE_DRAPE=1: the character viewer's seatedDrape (createCostumeCloth's option; off in the game's behaviour)
  const cloth = createCostumeCloth(model, clothJson, undefined, { seatedDrape: process.env.ORACLE_DRAPE === "1" });
  if (!cloth) throw new Error(`createCostumeCloth returned null for ${cid}`);
  if (process.env.ORACLE_ROOT && !rootFirst) placeRoot();

  let hips: THREE.Object3D | null = null;
  let head: THREE.Object3D | null = null;
  let rUpLeg: THREE.Object3D | null = null;
  let skirtSm: THREE.SkinnedMesh | null = null;
  const byOrig = new Map<string, THREE.Object3D>();
  model.traverse((o) => {
    const n = (o.userData.__origName as string) || o.name;
    byOrig.set(n, o);
    if (/_Hips$/.test(n)) hips = o;
    if (/_Head$/.test(n)) head = o;
    if (/_RUpLeg$/.test(n)) rUpLeg = o;
    if ((o as THREE.SkinnedMesh).isSkinnedMesh && n === "Skirt") skirtSm = o as THREE.SkinnedMesh;
  });
  // Version 3 (ClothMotionOracleProbe): the whole animated pose per frame, every non-SP node by name, in capture order
  // (a name Unity has twice maps to the GLB's nodes of that name in order)
  const poseNodes: (THREE.Object3D | null)[] = [];
  if (oracle.poseNames) {
    const byName = new Map<string, THREE.Object3D[]>();
    model.traverse((o) => {
      const n = (o.userData.__origName as string) || o.name;
      if (!byName.has(n)) byName.set(n, []);
      byName.get(n)!.push(o);
    });
    const used = new Map<string, number>();
    for (const n of oracle.poseNames as string[]) {
      const k = used.get(n) ?? 0;
      used.set(n, k + 1);
      poseNodes.push(byName.get(n)?.[k] ?? null);
    }
  }
  const skirtStride: number = (oracle.version ?? 1) >= 3 ? 5 : 10;
  let override: [THREE.Object3D, number[]][] | null = null;
  if (process.env.ORACLE_POSE_OVERRIDE) {
    const ov = JSON.parse(fs.readFileSync(process.env.ORACLE_POSE_OVERRIDE, "utf8")).pose as Record<string, number[]>;
    const filter = new RegExp(process.env.ORACLE_OVERRIDE_FILTER ?? ".");
    override = [];
    for (const [n, t] of Object.entries(ov)) {
      const o = byOrig.get(n);
      if (o && filter.test(n)) override.push([o, t]);
    }
    console.log(`  pose override: ${override.length} nodes`);
  }
  const resetAt: number = oracle.phases?.action?.[0] ?? -1;
  let didReset = false;
  const spNodes = (oracle.spNames as string[]).map((n) => byOrig.get(n) ?? null);
  const spMask = (oracle.spNames as string[]).map((n) => process.env.ORACLE_SP_ALL === "1" || /Hair|Skirt|Tie|Necktie|Collar|Drape|Ribbon|Chain/.test(n));
  const skirtCount = skirtSm ? (skirtSm as THREE.SkinnedMesh).geometry.getAttribute("position").count : 0;
  const unityCount = oracle.frames[0]?.skirtCount ?? 0;

  const wp = new THREE.Vector3();
  const sv = new THREE.Vector3();
  const spPer: number[][] = [];
  const skPer: number[][] = [];
  const flutOurs: number[][] = [];
  const flutUnity: number[][] = [];
  let prevOurs: number[] | null = null, prevUnity: number[][] | null = null, prevSkF = 0;
  let maxErr = 0, worstBone = "";
  // ORACLE_SP_DETAIL=1: RMS per SP chain (bone names without their _NN index) and phase
  const spDetail = process.env.ORACLE_SP_DETAIL === "1";
  const spSq: [number, number][][] = [];
  const fps: number = oracle.fps ?? 60;
  let prevF = -1;
  // ORACLE_STEP=n replays every nth frame (dt n/60, as at a lower frame rate); ORACLE_JITTER=1 skips 0-5 frames at
  // random (seeded), as with uneven frame times
  const step = Number(process.env.ORACLE_STEP ?? 1);
  const jitter = process.env.ORACLE_JITTER === "1";
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  let nextF = 0;
  // (a lone frame number is that frame)
  const frameRange = process.env.ORACLE_FRAMES ? (([a, b]) => [a, b ?? a])(process.env.ORACLE_FRAMES.split("-").map(Number)) : null;
  for (const fr of oracle.frames) {
    // The capture skips frames where Unity ran no simulation: step by the frames that passed
    const f: number = fr.f ?? prevF + 1;
    if (f < nextF && f !== resetAt) continue;
    nextF = f + (jitter ? 1 + Math.floor(rnd() * 6) : step);
    const dt = prevF < 0 ? 1 / fps : (f - prevF) / fps;
    prevF = f;
    if (fr.pose) {
      for (let i = 0; i < poseNodes.length; i++) {
        const o = poseNodes[i], t = fr.pose[i] as number[];
        if (!o || !t) continue;
        o.position.set(t[0], t[1], t[2]);
        o.quaternion.set(t[3], t[4], t[5], t[6]);
      }
    } else {
      if (hips) hips.position.fromArray(fr.hipsPos);
      if (hips && fr.hipsRot) hips.quaternion.fromArray(fr.hipsRot);
      if (head) head.quaternion.fromArray(fr.headRot);
      if (rUpLeg) rUpLeg.quaternion.fromArray(fr.rLegRot);
    }
    // ORACLE_POSE_OVERRIDE=<json {pose: {name: [px,py,pz,qx,qy,qz,qw]}}>: from the motion's first frame, hold that pose
    // (nodes matching ORACLE_OVERRIDE_FILTER, default all) in place of the capture's, to bisect pose differences
    if (override && f >= resetAt) {
      for (const [o, t] of override) {
        o.position.set(t[0], t[1], t[2]);
        o.quaternion.set(t[3], t[4], t[5], t[6]);
      }
    }
    if (noSim || (resetAt >= 0 && f >= resetAt && !didReset)) cloth.reset(); // Unity's ResetCloth at the motion's first frame
    if (resetAt >= 0 && f >= resetAt) didReset = true;
    cloth.update(noSim ? 0 : dt);
    model.updateMatrixWorld(true);
    const sp: number[] = [];
    for (let i = 0; i < spNodes.length; i++) {
      if (!spMask[i] || !spNodes[i]) continue;
      wp.setFromMatrixPosition(spNodes[i]!.matrixWorld);
      const op = fr.spPos[i] as [number, number, number];
      const d = Math.hypot(wp.x - op[0], wp.y - op[1], wp.z - op[2]);
      sp.push(d);
      if (d > maxErr) { maxErr = d; worstBone = `${oracle.spNames[i]} f${fr.f}`; }
      if (spDetail) (spSq[i] ??= []).push([f, d]);
    }
    spPer[f] = sp;
    const sk: number[] = [];
    if (skirtSm && fr.skirtVerts && skirtCount === unityCount) {
      const ours: number[] = [];
      for (let k = 0; k < fr.skirtVerts.length; k++) {
        evalSkinnedWorld(skirtSm, k * skirtStride, sv);
        const ov = fr.skirtVerts[k] as [number, number, number];
        sk.push(Math.hypot(sv.x - ov[0], sv.y - ov[1], sv.z - ov[2]));
        ours.push(sv.x, sv.y, sv.z);
      }
      // flutter: mean frame-to-frame skirt vertex motion, ours and Unity's
      if (prevOurs && prevUnity) {
        const gap = f - prevSkF;
        let mo = 0, mu = 0;
        for (let k = 0; k < fr.skirtVerts.length; k++) {
          const ov = fr.skirtVerts[k] as number[], pu = prevUnity[k] as number[];
          mo += Math.hypot(ours[k * 3] - prevOurs[k * 3], ours[k * 3 + 1] - prevOurs[k * 3 + 1], ours[k * 3 + 2] - prevOurs[k * 3 + 2]);
          mu += Math.hypot(ov[0] - pu[0], ov[1] - pu[1], ov[2] - pu[2]);
        }
        flutOurs[f] = [mo / fr.skirtVerts.length / gap];
        flutUnity[f] = [mu / fr.skirtVerts.length / gap];
      }
      prevOurs = ours;
      prevUnity = fr.skirtVerts;
      prevSkF = f;
    }
    skPer[f] = sk;
    // ORACLE_FRAMES=a-b: RMS and worst per frame in that range (the frames after a reset)
    if (frameRange && f >= frameRange[0] && f <= frameRange[1]) {
      const r = (a: number[]) => (a.length ? `${(Math.sqrt(a.reduce((s, d) => s + d * d, 0) / a.length) * 100).toFixed(2)} (max ${(Math.max(...a) * 100).toFixed(1)})` : "-");
      console.log(`  f${f}: SP ${r(sp)} | skirt ${r(sk)} cm`);
    }
    // ORACLE_DUMP_PARTICLES=<file> [ORACLE_DUMP_FRAME=f]: every cloth's particles, ours and Unity's, at that frame
    if (process.env.ORACLE_DUMP_PARTICLES && (process.env.ORACLE_DUMP_FRAME ? f === Number(process.env.ORACLE_DUMP_FRAME) : fr === oracle.frames[oracle.frames.length - 1])) {
      const ours = (cloth.particles?.() ?? []).map((c) => ({ cloth: c.cloth, pos: Array.from(c.pos), base: Array.from(c.base), baseRot: Array.from(c.baseRot), baseNormal: Array.from(c.baseNormal), fixed: Array.from(c.fixed), bones: c.bones }));
      const spOurs = spNodes.map((n) => (n ? new THREE.Vector3().setFromMatrixPosition(n.matrixWorld).toArray() : null));
      const spRotOurs = spNodes.map((n) => (n ? n.getWorldQuaternion(new THREE.Quaternion()).toArray() : null));
      fs.writeFileSync(process.env.ORACLE_DUMP_PARTICLES, JSON.stringify({ f, ours, unity: fr.particles ?? null, spNames: oracle.spNames, spOurs, spUnity: fr.spPos, spRotOurs, spRotUnity: fr.spRot ?? null }));
    }
    if (process.env.ORACLE_DUMP_LAST && (process.env.ORACLE_DUMP_FRAME ? f === Number(process.env.ORACLE_DUMP_FRAME) : fr === oracle.frames[oracle.frames.length - 1]) && skirtSm && fr.skirtVerts) {
      const ours: number[] = [];
      for (let k = 0; k < fr.skirtVerts.length; k++) { evalSkinnedWorld(skirtSm, k * skirtStride, sv); ours.push(sv.x, sv.y, sv.z); }
      const spOurs = spNodes.map((n) => (n ? new THREE.Vector3().setFromMatrixPosition(n.matrixWorld).toArray() : null));
      const sk = skirtSm as THREE.SkinnedMesh;
      const si = sk.geometry.getAttribute("skinIndex"), sw = sk.geometry.getAttribute("skinWeight");
      const skin = fr.skirtVerts.map((_: unknown, k: number) => [0, 1, 2, 3].filter((j) => sw.getComponent(k * skirtStride, j) > 0.01).map((j) => [(sk.skeleton.bones[si.getComponent(k * skirtStride, j)].userData.__origName as string) ?? sk.skeleton.bones[si.getComponent(k * skirtStride, j)].name, +sw.getComponent(k * skirtStride, j).toFixed(2)]));
      // every skirt vertex of ours too (`all`: to measure a drape, not to compare with Unity's every 5th)
      const all: number[] = [];
      for (let k = 0; k < sk.geometry.getAttribute("position").count; k++) { evalSkinnedWorld(sk, k, sv); all.push(sv.x, sv.y, sv.z); }
      fs.writeFileSync(process.env.ORACLE_DUMP_LAST, JSON.stringify({ f, ours, unity: fr.skirtVerts.flat(), spOurs, spUnity: fr.spPos, spNames: oracle.spNames, skin, all }));
    }
  }
  // Version 1 captures: 20 rest, 40 motion, 30 settle frames; version 2 names its phases
  const phases: Record<string, [number, number]> = oracle.phases ?? { rest: [0, 20], motion: [20, 60], settle: [60, 90] };
  const fmt = (per: number[][]) =>
    `all ${phaseRms(per, 0, per.length)} | ` +
    Object.entries(phases).map(([k, [a, b]]) => `${k} ${phaseRms(per, a, b)}`).join(" | ") + " cm";
  console.log(`Oracle ${cid}${noSim ? " (no simulation)" : ""}: ${JSON.stringify(cloth.stats)}`);
  console.log(`  SP bones   ${fmt(spPer)}; worst ${(maxErr * 100).toFixed(1)} cm ${worstBone}`);
  if (spDetail) {
    const chains = new Map<string, [number, number][]>();
    (oracle.spNames as string[]).forEach((n, i) => {
      if (!spSq[i]) return;
      const key = n.replace(/^.*?_SP_/, "").replace(/_(\d+|End)$/, "");
      chains.set(key, [...(chains.get(key) ?? []), ...spSq[i]]);
    });
    const rms = (a: [number, number][], lo: number, hi: number) => {
      const v = a.filter(([f]) => f >= lo && f < hi).map(([, d]) => d);
      return v.length ? (Math.sqrt(v.reduce((x, d) => x + d * d, 0) / v.length) * 100).toFixed(2) : "-";
    };
    const rows = [...chains.entries()].map(([k, a]) => [k, rms(a, 0, 1e9), ...Object.values(phases).map(([lo, hi]) => rms(a, lo, hi))]);
    const num = (v: unknown) => (v === "-" ? -1 : Number(v));
    rows.sort((x, y) => num(y[1]) - num(x[1]));
    console.log(`  per chain (cm): all | ${Object.keys(phases).join(" | ")}`);
    for (const r of rows) console.log(`    ${String(r[0]).padEnd(22)} ${r.slice(1).join(" | ")}`);
  }
  if (skirtSm) {
    // Unity's skirt vertices are baked at the start of the next frame, after MagicaCloth has put bone cloth
    // transforms back to their initial local poses: only a mesh cloth's are comparable
    console.log(skirtCount === unityCount
      ? `  Skirt vrts ${fmt(skPer)}${cloth.stats.meshes === 0 ? " (bone cloth: Unity's are its restored pose, not comparable)" : ""}` +
        (flutUnity.length ? `\n  Flutter (mean skirt vertex motion per frame) ours ${fmt(flutOurs)}\n                                        Unity ${fmt(flutUnity)}` : "")
      : `  Skirt vrts not compared: ${skirtCount} vertices here, ${unityCount} in Unity`);
  }
  return { sp: spPer.map((a) => Math.sqrt(a.reduce((s, d) => s + d * d, 0) / Math.max(1, a.length))), sk: skPer.map((a) => Math.sqrt(a.reduce((s, d) => s + d * d, 0) / Math.max(1, a.length))) };
}

function runSmoke(costumesDir: string, clothDir: string, cids: string[]): void {
  let ok = 0, fail = 0;
  for (const cid of cids) {
    const clothPath = path.join(clothDir, `${cid}_cloth.json`);
    if (!fs.existsSync(clothPath)) continue;
    const { model } = loadGlbRig(findGlb(costumesDir, cid));
    const clothJson: CostumeClothJson = JSON.parse(fs.readFileSync(clothPath, "utf8"));
    const cloth = createCostumeCloth(model, clothJson);
    if (!cloth) {
      console.error(`  [FAIL] ${cid}: createCostumeCloth returned null`);
      fail++;
      continue;
    }

    let hips: THREE.Object3D | null = null;
    let head: THREE.Object3D | null = null;
    let rUpLeg: THREE.Object3D | null = null;
    const spBones: THREE.Object3D[] = [];
    model.traverse((o) => {
      const n = (o.userData.__origName as string) || o.name;
      if (/_Hips$/.test(n)) hips = o;
      if (/_Head$/.test(n)) head = o;
      if (/_RUpLeg$/.test(n)) rUpLeg = o;
      if (/_SP_/.test(n)) spBones.push(o);
    });
    const hipsRest = hips ? (hips as THREE.Object3D).position.clone() : new THREE.Vector3();
    const headRest = head ? (head as THREE.Object3D).quaternion.clone() : new THREE.Quaternion();
    const rLegRest = rUpLeg ? (rUpLeg as THREE.Object3D).quaternion.clone() : new THREE.Quaternion();
    const spRestQ = spBones.map((b) => b.quaternion.clone());

    let nan = false;
    let restMaxDeg = 0;
    let swayMaxDeg = 0;
    let settleMaxDeg = 0;
    const axisY = new THREE.Vector3(0, 1, 0);
    const axisX = new THREE.Vector3(1, 0, 0);
    const qTmp = new THREE.Quaternion();

    for (let f = 0; f < 180; f++) {
      let sway = 0, headDeg = 0, kickDeg = 0;
      if (f >= 30 && f < 110) {
        const u = (f - 30) / 60;
        const s = Math.sin(2 * Math.PI * 1.5 * u);
        sway = 0.15 * s;
        headDeg = 25 * s;
        kickDeg = 45 * Math.max(0, s);
      }
      if (f === 160) sway = 2.5; // teleport test!
      if (hips) (hips as THREE.Object3D).position.set(hipsRest.x + sway, hipsRest.y, hipsRest.z);
      if (head) (head as THREE.Object3D).quaternion.copy(headRest).premultiply(qTmp.setFromAxisAngle(axisY, THREE.MathUtils.degToRad(headDeg)));
      if (rUpLeg) (rUpLeg as THREE.Object3D).quaternion.copy(rLegRest).premultiply(qTmp.setFromAxisAngle(axisX, THREE.MathUtils.degToRad(kickDeg)));

      cloth.update(1 / 60);

      for (let i = 0; i < spBones.length; i++) {
        const q = spBones[i].quaternion;
        if (!Number.isFinite(q.x) || !Number.isFinite(q.y) || !Number.isFinite(q.z) || !Number.isFinite(q.w)) {
          nan = true;
          break;
        }
        const deg = THREE.MathUtils.radToDeg(q.angleTo(spRestQ[i]));
        if (f === 29 && deg > restMaxDeg) restMaxDeg = deg;
        if (f >= 30 && f < 110 && deg > swayMaxDeg) swayMaxDeg = deg;
        if (f === 159 && deg > settleMaxDeg) settleMaxDeg = deg;
      }
      if (nan) break;
    }

    const bad = nan || swayMaxDeg < 0.5 || swayMaxDeg > 140;
    console.log(
      `  [${bad ? "WARN" : "OK  "}] ${cid} (${cloth.system}, chains=${cloth.stats.chains}, p=${cloth.stats.particles}, m=${cloth.stats.meshes}): ` +
      `rest=${restMaxDeg.toFixed(1)}° sway=${swayMaxDeg.toFixed(1)}° settle=${settleMaxDeg.toFixed(1)}° nan=${nan}`
    );
    if (nan) fail++; else ok++;
  }
  console.log(`Smoke summary: ${ok} ok, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

/** The smoke test's sway (hips side to side, head turning, a kick) at frame f, on a rig's bones. */
function swayRig(model: THREE.Object3D) {
  let hips: THREE.Object3D | null = null, head: THREE.Object3D | null = null, rUpLeg: THREE.Object3D | null = null;
  const sp: THREE.Object3D[] = [], skinned: THREE.SkinnedMesh[] = [];
  model.traverse((o) => {
    const n = (o.userData.__origName as string) || o.name;
    if (/_Hips$/.test(n)) hips = o;
    if (/_Head$/.test(n)) head = o;
    if (/_RUpLeg$/.test(n)) rUpLeg = o;
    if (/_SP_/.test(n)) sp.push(o);
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) skinned.push(o as THREE.SkinnedMesh);
  });
  const rest = [hips, head, rUpLeg].map((o) => (o as THREE.Object3D | null) && { p: (o as THREE.Object3D).position.clone(), q: (o as THREE.Object3D).quaternion.clone() });
  const q = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0), X = new THREE.Vector3(1, 0, 0);
  return {
    sp, skinned,
    at(f: number) {
      const s = Math.sin(2 * Math.PI * 1.5 * (f / 60));
      if (hips) (hips as THREE.Object3D).position.copy(rest[0]!.p).x += 0.15 * s;
      if (head) (head as THREE.Object3D).quaternion.copy(rest[1]!.q).premultiply(q.setFromAxisAngle(Y, THREE.MathUtils.degToRad(25 * s)));
      if (rUpLeg) (rUpLeg as THREE.Object3D).quaternion.copy(rest[2]!.q).premultiply(q.setFromAxisAngle(X, THREE.MathUtils.degToRad(45 * Math.max(0, s))));
    },
  };
}

function runRebase(costumesDir: string, clothDir: string, cids: string[]): void {
  let fail = 0;
  for (const cid of cids) {
    const clothPath = path.join(clothDir, `${cid}_cloth.json`);
    if (!fs.existsSync(clothPath)) continue;
    const json: CostumeClothJson = JSON.parse(fs.readFileSync(clothPath, "utf8"));
    const rot = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 2.1), move = new THREE.Vector3(7.5, 0.6, -12);
    // 0 the reference; 1 put down at (rot, move) mid-swing and rebased; 2 put down there without; 3 there from the start
    // (the baseline: the same motion in another place, which float32 rounding alone makes differ)
    const copies = [0, 1, 2, 3].map((k) => {
      const root = new THREE.Group(), { model } = loadGlbRig(findGlb(costumesDir, cid));
      root.add(model);
      if (k === 3) { root.quaternion.copy(rot); root.position.copy(move); }
      root.updateMatrixWorld(true);
      return { root, cloth: createCostumeCloth(model, JSON.parse(JSON.stringify(json)))!, rig: swayRig(model) };
    });
    if (!copies[0].cloth) continue;
    const trace: number[] = [], vtrace: number[] = [];
    const worst = [0, 0, 0], worstBone = ["", "", ""], verts = [0, 0, 0], qa = new THREE.Quaternion(), qb = new THREE.Quaternion();
    for (let f = 0; f < 110; f++) {
      if (f === 45) for (const [k, c] of copies.entries()) {
        if (k === 0 || k === 3) continue;
        // (her root put down somewhere else, as the campus re-bases her onto the room she walks into)
        c.root.quaternion.copy(rot); c.root.position.copy(move); c.root.updateMatrixWorld(true);
        if (k === 1) c.cloth.rebase(rot, move);
      }
      for (const c of copies) { c.rig.at(f); c.root.updateMatrixWorld(true); c.cloth.update(1 / 60); }
      if (f < 45) continue;
      for (const k of [1, 2, 3]) {
        const [a, b] = [copies[0].rig, copies[k].rig];
        // (normalized: written from float32 particles, |q| is 1 ± 1e-7, and angleTo(q, q) would be 0.05°)
        for (let i = 0; i < a.sp.length; i++) {
          const d = THREE.MathUtils.radToDeg(qa.copy(a.sp[i].quaternion).normalize().angleTo(qb.copy(b.sp[i].quaternion).normalize()));
          if (d > worst[k - 1]) [worst[k - 1], worstBone[k - 1]] = [d, `${(a.sp[i].userData.__origName as string) || a.sp[i].name}@${f}`];
          if (k === 1 && d > (trace[f] ?? 0)) trace[f] = d;
        }
        for (let m = 0; m < a.skinned.length; m++) {
          const pa = a.skinned[m].geometry.getAttribute("position").array, pb = b.skinned[m].geometry.getAttribute("position").array;
          for (let i = 0; i < pa.length; i++) {
            verts[k - 1] = Math.max(verts[k - 1], Math.abs(pa[i] - pb[i]));
            if (k === 1) vtrace[f] = Math.max(vtrace[f] ?? 0, Math.abs(pa[i] - pb[i]));
          }
        }
      }
    }
    if (process.env.REBASE_TRACE) {
      console.log(`    rebased, worst bone per frame from 45 (°): ${trace.slice(45).map((d) => d.toFixed(3)).join(" ")}`);
      console.log(`    rebased, worst vertex per frame from 45 (mm): ${vtrace.slice(45).map((d) => (d * 1000).toFixed(3)).join(" ")}`);
    }
    // at float32's rounding for the first frames after it (0.1°, 0.05 mm 14 m out) (a state left behind shows at once, by degrees mid-swing), and
    // far from starting again after (a contact or a limit later can turn rounding into degrees, as in the baseline)
    const early = Math.max(0, ...Array.from(trace.slice(45, 50), (d) => d ?? 0)), earlyV = Math.max(0, ...Array.from(vtrace.slice(45, 50), (d) => d ?? 0));
    const ok = early < 0.1 && earlyV < 5e-5 && worst[0] <= 0.25 * Math.max(worst[1], 0.4) && verts[0] <= 0.25 * Math.max(verts[1], 4e-5);
    if (!ok) fail++;
    console.log(`  [${ok ? "OK  " : "FAIL"}] ${cid} (${copies[0].cloth.system}, chains=${copies[0].cloth.stats.chains}, m=${copies[0].cloth.stats.meshes}): ` +
      `rebased: first 5 frames ${early.toFixed(4)}°, ${(earlyV * 1000).toFixed(4)} mm; all ${worst[0].toFixed(4)}° (${worstBone[0]}), vertices ${(verts[0] * 100).toFixed(4)} cm off; ` +
      `there from the start: ${worst[2].toFixed(4)}°, ${(verts[2] * 100).toFixed(4)} cm; moved without: ${worst[1].toFixed(2)}°, ${(verts[1] * 100).toFixed(2)} cm`);
  }
  if (fail) process.exit(1);
}

const [, , cmd, ...rest] = process.argv;
const mainRoot = fs.existsSync("public/assets/3d/costume") ? "." : path.resolve("../../..");
const costumesDir = process.env.COSTUME_DIR ?? path.join(mainRoot, "public/assets/3d/costume");
const clothDir = process.env.CLOTH_DIR ?? path.join(mainRoot, "public/assets/live/cloth");

// CLOTH_WASM=src/engine/clothWasm.wasm: MagicaCloth on the WASM solver (clothWasm.ts), as the site runs it
if (process.env.CLOTH_WASM) await initClothWasm(fs.readFileSync(process.env.CLOTH_WASM));

if (cmd === "oracle") {
  runOracle(costumesDir, clothDir, rest[0], rest[1], rest[2] === "--no-sim");
} else if (cmd === "rebase") {
  runRebase(costumesDir, clothDir, rest);
} else if (cmd === "smoke") {
  const cids = rest.length > 0 ? rest : fs.readdirSync(costumesDir).filter((d) => d.startsWith("3d_costume_")).sort().slice(0, 20);
  runSmoke(costumesDir, clothDir, cids);
} else {
  console.error("Usage: cloth_check.mjs oracle <cid> <oracle.json> | smoke [cid ...] | rebase <cid ...>");
  process.exit(2);
}
