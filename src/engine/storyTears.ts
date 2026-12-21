/**
 * Tears in the story ([涙生成] / [涙再生] / [全涙停止] / [流涙停止]), ported from the game's SchoolTears code (5.1.0;
 * docs/story-reader.md "Tears"). A character's `3d_tears_<id>` prefab (scripts/export_tears.py: <id>.glb + <id>.json)
 * hangs under her costume; its own Spine_03 / Neck / Head follow the body like the face rig (FaceBonesCopier.Start
 * finds the costume Animator's UpperChest, Neck and Head, RVA 0x4F4AFF0; LateUpdate copies UpperChest's world pose
 * and the Neck and Head local rotations, RVA 0x4F4B130), and its Animator (tearsAnimator.ts) shows the pooled tears,
 * streaks and drops. What drives the Animator:
 * - TearsHandler.SetCryLv (RVA 0x3F0D13C) / StopCry (0x3F0D1D4) / StopCryFlowOnly (0x3F0D20C): a store level (1 the
 *   first hold, 2 the second) and a flow level (3-5) through TearsController.SetCryLevel (0x451DE90): 0 IsCry off;
 *   1 IsCry; 2 IsCry + 2ndCry; 3 random flows (TearsSettings' level-3 Flow_* triggers), CanLoop off; 4 / 5 its own
 *   flows with CanLoop on (the long streaks keep running). Every level resets the random flow and its triggers.
 * - the random flow (TearsAnimator.StartRandomFlow, 0x451D384): each of the level's Flow_* triggers counts down a
 *   time drawn from [min, max] (1-3 s), fires when it runs out, and draws again. The countdowns start when the prefab
 *   loads (SetupFlowDictionary, 0x451C4D8) and keep their place between levels.
 * - TearsAnimator.SetExpression (0x451CE68), from EmotionHandler.TransitionEmotions each frame of an expression
 *   change: Expression_<name> to the transition's ratio and every other Expression_* above 0 to 1 - ratio, for the
 *   expressions the controller lists (Kaho's NORMAL_TUUJO is listed with a trailing space, so it never matches: her
 *   default hold stays the TUUJO one until another listed expression comes); Blink (0x451CC94) from TransitionBlink:
 *   the closing eyelid's weight / 100.
 * - its particles (World space ParticleSystems with playOnAwake: a drop under the chin and splashes) start when a clip
 *   switches their object on; drawn by the choreo viewer's Shuriken port (live/particles.ts, timelineEffects.ts) in
 *   World space: a burst is born where the emitter is at its time, and the lower-lid splashes' Inherit Velocity
 *   (Current, × -0.04) moves them against the face's motion while it moves.
 */
import * as THREE from "three";
import { STEP, SystemSim, hash, type SystemJson } from "../live/particles";
import { SystemDraw, cachedTexture, cameraBasis, type EffectsTimelineJson } from "../live/timelineEffects";
import { assetUrl } from "../remoteAssets";
import { createFaceBonesCopier, recordedPairs } from "./faceBonesCopier";
import { bindObjectSpace } from "./gameToonMaterial";
import { TearsAnimator, type ControllerJson } from "./tearsAnimator";

export interface TearsJson extends ControllerJson {
  format: string;
  id: string;
  settings: { autoCry: Record<string, string[]> };
  particles: (Omit<SystemJson, "windows" | "pos" | "rot"> & { space: number })[];
  meshes: EffectsTimelineJson["meshes"];
}

/** Where a tears asset's level stands (TearsHandler.nowLvStore / nowLvFlow, the flow interval). */
export interface TearsLevels {
  store: number;
  flow: number;
  flowInterval?: [number, number] | number[];
}

const P_TRIGGER = 9;
const DEG = Math.PI / 180;

/** Unity euler angles (degrees, applied z, x, y) -> a Unity quaternion. */
function unityEulerQuat(e: number[], out: THREE.Quaternion) {
  const qx = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), e[0] * DEG);
  const qy = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), e[1] * DEG);
  const qz = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), e[2] * DEG);
  return out.copy(qy).multiply(qx).multiply(qz);
}

interface Target {
  node: THREE.Object3D;
  /** the mesh's outline twin (prepareGameCostume), switched with it */
  twin: THREE.Object3D | null;
}

interface ParticleSlot {
  node: THREE.Object3D;
  sys: TearsJson["particles"][number];
  key: string;
  sim: SystemSim | null;
  draw: SystemDraw | null;
  acc: number;
  plays: number;
  wasOn: boolean;
  /** the emitter's Unity world pose at the end of the last frame */
  pos: [number, number, number];
  rot: THREE.Quaternion;
}

export class StoryTears {
  /** the prefab's root node (under the GLB scene) */
  readonly root: THREE.Object3D;
  /** the particles' draws, in world space: add to the stage's scene */
  readonly fx = new THREE.Group();
  readonly anim: TearsAnimator;
  private targets: (Target | null)[];
  /** FaceBonesCopier on the prefab's Spine_03 / Neck / Head, once attached to a costume */
  private copyBones: (() => void) | null = null;
  /** the defaults' keys, parsed once: [target, property, key] */
  private keys: [Target, string, string][] = [];
  // TearsHandler / TearsAnimator state
  private nowStore = 0;
  private nowFlow = 0;
  private minInterval = 1;
  private maxInterval = 3;
  private flowTimers = new Map<string, number>();
  private randomFlow: string[] = [];
  private expressionNames: Set<string>;
  private particles: ParticleSlot[] = [];
  private textures = new Map<string, THREE.Texture>();
  private matTargets = new Map<THREE.Mesh, THREE.ShaderMaterial[]>();
  private textureLoader = new THREE.TextureLoader();
  private tmpQ = new THREE.Quaternion();
  private tmpQ0 = new THREE.Quaternion();
  private tmpQ1 = new THREE.Quaternion();
  private tmpP = new THREE.Vector3();
  private tmpS = new THREE.Vector3();

  constructor(readonly data: TearsJson, scene: THREE.Object3D) {
    this.root = scene.children.find((c) => origName(c) === data.id) ?? scene.children[0] ?? scene;
    this.anim = new TearsAnimator(data);
    this.expressionNames = new Set(this.anim.paramNames(1).filter((n) => n.includes("Expression_")));
    // SetupFlowDictionary: every Flow_ trigger's countdown, drawn with the constructor's interval (1, 3)
    for (const p of this.anim.paramNames(P_TRIGGER)) if (p.includes("Flow_")) this.flowTimers.set(p, this.range());
    this.targets = data.nodes.map((path) => {
      const node = this.find(path);
      if (!node) return null;
      const twin = node.parent?.children.find((c) => c.userData.toonOutlineOf === node.name && c !== node) ?? null;
      return { node, twin };
    });
    // material values are per renderer in Unity (property blocks): each animated renderer gets its own copy
    const animatedMats = new Set<number>();
    for (const k of Object.keys(data.defaults)) if (k.includes("|m:")) animatedMats.add(Number(k.slice(0, k.indexOf("|"))));
    for (const ni of animatedMats) {
      const t = this.targets[ni];
      if (!t) continue;
      const mats: THREE.ShaderMaterial[] = [];
      for (const o of [t.node, t.twin]) {
        const m = o as THREE.Mesh | null;
        if (!m?.isMesh || !(m.material as THREE.ShaderMaterial)?.uniforms) continue;
        const src = m.material as THREE.ShaderMaterial;
        const copy = src.clone();
        copy.userData = { ...src.userData };
        // ShaderMaterial.clone copies textures too (never uploaded: they'd sample nothing); share the originals
        for (const [k, u] of Object.entries(src.uniforms)) if ((u.value as THREE.Texture)?.isTexture) copy.uniforms[k].value = u.value;
        m.material = copy;
        mats.push(copy);
      }
      if (mats.length) this.matTargets.set(t.node as THREE.Mesh, mats);
    }
    // Unity draws a skinned mesh in its root bone's space; the prefab repeats joint names in every branch (four
    // joint_down6, eight Joint_TD), so prepareGameCostume's lookup by name found another branch's (one the Animator
    // scales to 0 at times: its rotation came out NaN and the streaks vanished). Use the bone in the mesh's own skeleton.
    this.root.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (!m.isSkinnedMesh || m.userData.toonOutlineOf) return;
      const name = m.userData.rootBone as string | undefined;
      const bone = name ? m.skeleton.bones.find((b) => origName(b) === name) : undefined;
      if (!bone) return;
      bindObjectSpace(m, bone);
      const twin = m.parent?.children.find((c) => c.userData.toonOutlineOf === m.name && c !== m) as THREE.Mesh | undefined;
      if (twin) bindObjectSpace(twin, bone);
    });
    for (const key of Object.keys(data.defaults)) {
      const bar = key.indexOf("|");
      const t = this.targets[Number(key.slice(0, bar))];
      if (t) this.keys.push([t, key.slice(bar + 1), key]);
    }
    for (const sys of data.particles) {
      const node = this.find(sys.path);
      if (node)
        this.particles.push({
          node, sys, key: `${data.id}/${sys.path}`, sim: null, draw: null, acc: 0, plays: 0, wasOn: false,
          pos: [0, 0, 0], rot: new THREE.Quaternion(),
        });
    }
    this.fx.name = `tears ${data.id}`;
    if (import.meta.env.DEV) ((window as unknown as { __tears?: Record<string, StoryTears> }).__tears ??= {})[data.id] = this;
    this.setCryLevel(0); // TearsHandler.Init
    this.anim.update(0);
    this.apply();
  }

  /** The prefab's own Neck and Head positions, and on a grafted head the face rig's they take (attach). */
  private ownChain: (THREE.Vector3 | null)[] | null = null;
  private onHead: (readonly [THREE.Object3D, THREE.Vector3])[] = [];

  private find(path: string): THREE.Object3D | null {
    let node: THREE.Object3D | undefined = this.root;
    for (const name of path.split("/")) {
      node = node?.children.find((c) => origName(c) === name && !c.userData.toonOutlineOf);
      if (!node) return null;
    }
    return node ?? null;
  }

  /** UnityEngine.Random.Range(min, max) */
  private range() {
    return this.minInterval + Math.random() * (this.maxInterval - this.minInterval);
  }

  /**
   * Put the prefab on a character: under `parent` (her stage group), its Spine_03 / Neck / Head following the costume
   * body's UpperChest / Neck / Head (the costume's own FaceBonesCopier pairs name them).
   */
  attach(parent: THREE.Object3D, costume: THREE.Object3D) {
    // FaceBonesCopier.Start finds the costume Animator's UpperChest, Neck and Head: the body bones the costume's own
    // face copier names
    const body = recordedPairs(costume);
    // a grafted head's face rig has the outfit body's neck and head offsets (headGraft.ts): its tears take them too,
    // to stay on its face; the prefab's own otherwise
    const chain = (["Neck", "Head"] as const).map((n) => this.root.getObjectByName(n) ?? null);
    this.ownChain ??= chain.map((n) => n?.position.clone() ?? null);
    const faceRig = body?.neck && body.head ? [costume.getObjectByName(body.neck[0]), costume.getObjectByName(body.head[0])] : [];
    const grafted = faceRig.some((n) => {
      for (let p: THREE.Object3D | null | undefined = n; p; p = p.parent) if (p.userData.grafted) return true;
      return false;
    });
    chain.forEach((n, i) => n && this.ownChain![i] && n.position.copy(this.ownChain![i]!));
    this.onHead = grafted ? chain.flatMap((n, i) => (n && faceRig[i] ? [[n, faceRig[i]!.position] as const] : [])) : [];
    this.apply();
    this.copyBones =
      body?.spine03 && body.neck && body.head
        ? createFaceBonesCopier(
            costume,
            { spine03: ["Spine_03", body.spine03[1]], neck: ["Neck", body.neck[1]], head: ["Head", body.head[1]] },
            this.root
          )
        : null;
    const scene = this.root.parent ?? this.root;
    if (scene.parent !== parent) parent.add(scene);
  }

  detach() {
    const scene = this.root.parent ?? this.root;
    scene.removeFromParent();
    this.clearParticles();
  }

  // --- TearsController.SetCryLevel / TearsHandler ------------------------------------------------------------

  private resetRandomFlow() {
    this.randomFlow = [];
    for (const p of this.flowTimers.keys()) this.anim.resetTrigger(p); // ResetTriggers
  }

  private setCryLevel(level: number) {
    const a = this.anim;
    if (level < 0 || level > 5) return;
    if (level <= 2) {
      a.setBool("IsCry", level > 0);
      a.setBool("2ndCry", level === 2);
      a.setBool("CanLoop", false);
      this.resetRandomFlow();
      return;
    }
    a.setBool("IsCry", true);
    this.resetRandomFlow();
    a.setBool("CanLoop", level >= 4);
    const list = this.data.settings.autoCry[String(level)] ?? [];
    this.randomFlow = [...this.flowTimers.keys()].filter((k) => list.includes(k));
  }

  /** TearsHandler.SetCryLv(store, flow, min, max) */
  setCryLv(store: number, flow: number, min = 1, max = 3) {
    const f = flow === 1 || flow === 2 ? 0 : flow;
    this.nowStore = store;
    this.nowFlow = f;
    this.minInterval = min;
    this.maxInterval = max;
    if (store === 0) this.stopCry();
    else if (f === 0) this.setCryLevel(this.nowStore);
    else {
      this.setCryLevel(store);
      this.setCryLevel(f);
    }
  }

  /** TearsHandler.StopCry: levels 0, SetCryLevel(0), FlowSpeed back to 1 */
  stopCry() {
    this.nowStore = 0;
    this.nowFlow = 0;
    this.setCryLevel(0);
    this.anim.setFloat("FlowSpeed", 1);
  }

  /** Whether these levels are the ones in force. */
  hasLevels(l: TearsLevels) {
    return l.store === this.nowStore && l.flow === this.nowFlow;
  }

  /** A line's levels (the build's TearsHandler state), when they differ from the ones in force. */
  setLevels(l: TearsLevels) {
    if (l.store === this.nowStore && l.flow === this.nowFlow) return;
    this.command(l);
  }

  /** A tears command's levels, applied as the command does (SetCryLv / StopCry: the random flow starts over). */
  command(l: TearsLevels) {
    const iv = l.flowInterval ?? [1, 3];
    if (l.store === 0) this.stopCry();
    else this.setCryLv(l.store, l.flow, iv[0] ?? 1, iv[1] ?? 3);
  }

  /** TearsAnimator.SetExpression(name, value) */
  setExpression(name: string, value: number) {
    const key = `Expression_${name}`;
    if (!this.expressionNames.has(key)) return;
    for (const p of this.expressionNames) if (p !== key && this.anim.getFloat(p) > 0) this.anim.setFloat(p, 1 - value);
    this.anim.setFloat(key, value);
  }

  /** TearsAnimator.SerBlink(value) */
  setBlink(value: number) {
    this.anim.setFloat("Blink", value);
  }

  /** A jump: the Animator from its default states with the line's parameters, run on `seconds` without particles. */
  restart(levels: TearsLevels, emotions: string[], seconds = 2) {
    this.clearParticles();
    for (const p of this.expressionNames) {
      const d = this.data.params.find((x) => x.name === p)?.default;
      this.anim.setFloat(p, typeof d === "number" ? d : 0);
    }
    for (const e of emotions) this.setExpression(e, 1);
    this.nowStore = -1; // force
    this.anim.resetStates();
    if (levels.store === 0) this.stopCry();
    else this.setCryLv(levels.store, levels.flow, levels.flowInterval?.[0] ?? 1, levels.flowInterval?.[1] ?? 3);
    for (let t = 0; t < seconds; t += 1 / 30) this.step(1 / 30);
    this.apply();
  }

  // --- per frame ---------------------------------------------------------------------------------------------

  private step(dt: number) {
    // the random flow's subscriptions run in Update, before the Animator
    for (const k of this.randomFlow) {
      const t = (this.flowTimers.get(k) ?? 0) - dt;
      if (t < 0) {
        this.anim.setTrigger(k);
        this.flowTimers.set(k, this.range());
      } else this.flowTimers.set(k, t);
    }
    this.anim.update(dt);
  }

  /** The frame's step: random flow, Animator, values onto the prefab, the face bones, particles. */
  update(dt: number, visible: boolean) {
    // an inactive GameObject's Animator doesn't run: nothing to do while she's hidden (her particles end)
    if (!visible) {
      this.updateParticles(dt, false);
      return;
    }
    this.step(dt);
    this.apply();
    this.copyBones?.();
    this.updateParticles(dt, true);
  }

  /** The Animator's values onto the GLB (Unity -> glTF: x mirrored), then a grafted head's neck and head (attach). */
  private apply() {
    this.applyAnimator();
    for (const [n, p] of this.onHead) n.position.copy(p);
  }

  private applyAnimator() {
    const vals = this.anim.values;
    const defaults = this.data.defaults;
    for (const [t, prop, key] of this.keys) {
      const d = defaults[key];
      const v = vals.get(key) ?? (typeof d === "number" ? [d] : d);
      const node = t.node;
      if (prop === "a") {
        const on = v[0] > 1e-6;
        node.visible = on;
        if (t.twin) t.twin.visible = on;
      } else if (prop === "p") node.position.set(-v[0], v[1], v[2]);
      else if (prop === "q") node.quaternion.set(v[0], -v[1], -v[2], v[3]);
      else if (prop === "s") node.scale.set(v[0], v[1], v[2]);
      else if (prop === "e") {
        unityEulerQuat(v, this.tmpQ);
        node.quaternion.set(this.tmpQ.x, -this.tmpQ.y, -this.tmpQ.z, this.tmpQ.w);
      } else if (prop.startsWith("bs:")) {
        const m = node as THREE.Mesh;
        const i = m.morphTargetDictionary?.[prop.slice(3)];
        if (i !== undefined && m.morphTargetInfluences) m.morphTargetInfluences[i] = v[0] / 100;
      } else if (prop.startsWith("m:")) {
        const [name, comp] = prop.slice(2).split(".");
        for (const mat of this.matTargets.get(node as THREE.Mesh) ?? []) {
          const u = mat.uniforms[name];
          if (!u) continue;
          if (comp && u.value instanceof THREE.Vector4) u.value.setComponent("xyzw".indexOf(comp), v[0]);
          else if (!comp) u.value = v[0];
        }
      }
    }
  }

  private activeInHierarchy(node: THREE.Object3D) {
    for (let n: THREE.Object3D | null = node; n && n !== this.root.parent; n = n.parent) if (!n.visible) return false;
    return true;
  }

  /**
   * A jump in the reader (the line's levels kept, so no restart) may have moved her: the emitters take their new place
   * without a velocity, as if they'd always been there (the game plays in order and never jumps).
   */
  jumped() {
    this.snapEmitters = true;
  }

  private snapEmitters = false;

  private updateParticles(dt: number, visible: boolean) {
    const snap = this.snapEmitters;
    this.snapEmitters = false;
    let posed = false;
    for (const p of this.particles) {
      const on = visible && this.activeInHierarchy(p.node);
      if ((on && !p.wasOn) || (on && p.sim)) {
        // the emitters' world matrices, once a frame (they share the face's chain of parents)
        if (!posed) this.root.updateWorldMatrix(true, true);
        posed = true;
      }
      if (on && !p.wasOn) this.startParticles(p);
      if (!on && p.wasOn) this.stopParticles(p);
      p.wasOn = on;
      if (!p.sim) continue;
      // World space: each step places new particles at the emitter's pose then (from last frame's to this one's) and
      // gives Inherit Velocity the emitter's velocity over the frame
      if (snap) this.emitterPose(p);
      const p0 = p.pos, q0 = this.tmpQ0.copy(p.rot);
      const p1 = this.emitterPose(p);
      const vel: [number, number, number] = dt > 0 ? [(p1[0] - p0[0]) / dt, (p1[1] - p0[1]) / dt, (p1[2] - p0[2]) / dt] : [0, 0, 0];
      const before = p.acc;
      p.acc += dt;
      for (let k = 1; p.acc >= STEP; k++) {
        const f = dt > 0 ? Math.min(1, (k * STEP - before) / dt) : 1;
        const q = this.tmpQ1.slerpQuaternions(q0, p.rot, f);
        p.sim.setEmitter([p0[0] + (p1[0] - p0[0]) * f, p0[1] + (p1[1] - p0[1]) * f, p0[2] + (p1[2] - p0[2]) * f], [q.x, q.y, q.z, q.w], vel);
        p.sim.step(STEP);
        p.acc -= STEP;
      }
    }
  }

  /**
   * The emitter's world pose now (its matrixWorld, brought up to date by updateParticles), in Unity's space (the
   * stage's world, x mirrored like the GLBs), kept on the slot.
   */
  private emitterPose(p: ParticleSlot): [number, number, number] {
    p.node.matrixWorld.decompose(this.tmpP, this.tmpQ, this.tmpS);
    p.pos = [-this.tmpP.x, this.tmpP.y, this.tmpP.z];
    p.rot.set(this.tmpQ.x, -this.tmpQ.y, -this.tmpQ.z, this.tmpQ.w);
    return p.pos;
  }

  /** Play on activation, from the emitter's pose now. */
  private startParticles(p: ParticleSlot) {
    const pos = this.emitterPose(p);
    const sys = { ...p.sys, windows: [], pos, rot: [p.rot.x, p.rot.y, p.rot.z, p.rot.w] } as unknown as SystemJson;
    p.sim = new SystemSim(sys, hash(`${p.key}/${p.plays++}`), true);
    p.acc = 0;
    if (!p.draw) {
      // the draw reads only the system's look (renderer, material, colour over life), the same every time
      p.draw = new SystemDraw(sys, this.data.meshes, (n) => this.texture(n), 0);
      this.fx.add(p.draw.mesh);
    }
  }

  private stopParticles(p: ParticleSlot) {
    p.sim = null;
    if (p.draw) p.draw.mesh.visible = false;
  }

  private clearParticles() {
    for (const p of this.particles) {
      this.stopParticles(p);
      p.wasOn = false;
    }
  }

  private texture(name: string): THREE.Texture {
    const url = assetUrl(`/assets/3d/tears/${this.data.id}/${encodeURIComponent(name)}.png`);
    return cachedTexture(this.textures, this.textureLoader, url, name, () => {});
  }

  /** The particles' instances for this camera (after its matrices are final). */
  draw(camera: THREE.Camera) {
    let basis: ReturnType<typeof cameraBasis> | null = null;
    for (const p of this.particles) {
      if (!p.draw) continue;
      if (!p.sim) {
        p.draw.mesh.visible = false;
        continue;
      }
      basis ??= cameraBasis(camera);
      p.draw.fill(p.sim, basis);
    }
  }

}

function origName(o: THREE.Object3D): string {
  return typeof o.userData.__origName === "string" ? o.userData.__origName : o.name;
}
