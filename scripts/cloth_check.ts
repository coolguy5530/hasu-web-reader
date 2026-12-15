/**
 * Headless Node verification & Unity oracle comparison for `src/engine/cloth.ts` and
 * `src/engine/castSwap/utjSpringBone.ts`.
 *
 * Rebuilds a costume GLB's node tree + SkinnedMeshes (positions, normals, skinIndex, skinWeight,
 * inverseBindMatrices) without WebGL, then runs `createCostumeCloth` on:
 *   - `oracle <costumeId> <oracle.json> [--no-sim]` : replays Unity PlayMode oracle poses, cm error per phase
 *   - `smoke <costumeId> ...`            : runs rest -> sway+kick -> settle -> teleport check
 *
 * Run:
 *   node_modules/.bin/esbuild scripts/cloth_check.ts --bundle --platform=node --format=esm \
 *     --outfile=/tmp/cloth_check.mjs && node /tmp/cloth_check.mjs <cmd> ...
 */
import * as fs from "node:fs";
import * as path from "node:path";
import * as THREE from "three";
import { createCostumeCloth, type CostumeClothJson } from "../src/engine/cloth";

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
  const oracle = JSON.parse(fs.readFileSync(oraclePath, "utf8"));
  const cloth = createCostumeCloth(model, clothJson);
  if (!cloth) throw new Error(`createCostumeCloth returned null for ${cid}`);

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
  const spNodes = (oracle.spNames as string[]).map((n) => byOrig.get(n) ?? null);
  const spMask = (oracle.spNames as string[]).map((n) => /Hair|Skirt|Tie|Necktie|Collar|Drape|Ribbon|Chain/.test(n));
  const skirtCount = skirtSm ? (skirtSm as THREE.SkinnedMesh).geometry.getAttribute("position").count : 0;
  const unityCount = oracle.frames[0]?.skirtCount ?? 0;

  const wp = new THREE.Vector3();
  const sv = new THREE.Vector3();
  const spPer: number[][] = [];
  const skPer: number[][] = [];
  let maxErr = 0, worstBone = "";
  const fps: number = oracle.fps ?? 60;
  let prevF = -1;
  for (const fr of oracle.frames) {
    // The capture skips frames where Unity ran no simulation: step by the frames that passed
    const f: number = fr.f ?? prevF + 1;
    const dt = prevF < 0 ? 1 / fps : (f - prevF) / fps;
    prevF = f;
    if (hips) hips.position.fromArray(fr.hipsPos);
    if (hips && fr.hipsRot) hips.quaternion.fromArray(fr.hipsRot);
    if (head) head.quaternion.fromArray(fr.headRot);
    if (rUpLeg) rUpLeg.quaternion.fromArray(fr.rLegRot);
    if (noSim) cloth.reset();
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
    }
    spPer[f] = sp;
    const sk: number[] = [];
    if (skirtSm && fr.skirtVerts && skirtCount === unityCount) {
      for (let k = 0; k < fr.skirtVerts.length; k++) {
        evalSkinnedWorld(skirtSm, k * 10, sv);
        const ov = fr.skirtVerts[k] as [number, number, number];
        sk.push(Math.hypot(sv.x - ov[0], sv.y - ov[1], sv.z - ov[2]));
      }
    }
    skPer[f] = sk;
  }
  // Version 1 captures: 20 rest, 40 motion, 30 settle frames; version 2 names its phases
  const phases: Record<string, [number, number]> = oracle.phases ?? { rest: [0, 20], motion: [20, 60], settle: [60, 90] };
  const fmt = (per: number[][]) =>
    `all ${phaseRms(per, 0, per.length)} | ` +
    Object.entries(phases).map(([k, [a, b]]) => `${k} ${phaseRms(per, a, b)}`).join(" | ") + " cm";
  console.log(`Oracle ${cid}${noSim ? " (no simulation)" : ""}: ${JSON.stringify(cloth.stats)}`);
  console.log(`  SP bones   ${fmt(spPer)}; worst ${(maxErr * 100).toFixed(1)} cm ${worstBone}`);
  if (skirtSm) {
    console.log(skirtCount === unityCount
      ? `  Skirt vrts ${fmt(skPer)}`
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

const [, , cmd, ...rest] = process.argv;
const mainRoot = fs.existsSync("public/assets/live/costume") ? "." : path.resolve("../../..");
const costumesDir = path.join(mainRoot, "public/assets/live/costume");
const clothDir = process.env.CLOTH_DIR ?? path.join(mainRoot, "public/assets/live/cloth");

if (cmd === "oracle") {
  runOracle(costumesDir, clothDir, rest[0], rest[1], rest[2] === "--no-sim");
} else if (cmd === "smoke") {
  const cids = rest.length > 0 ? rest : fs.readdirSync(costumesDir).filter((d) => d.startsWith("3d_costume_")).sort().slice(0, 20);
  runSmoke(costumesDir, clothDir, cids);
} else {
  console.error("Usage: cloth_check.mjs oracle <cid> <oracle.json> | smoke [cid ...]");
  process.exit(2);
}
