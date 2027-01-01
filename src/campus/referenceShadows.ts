import * as THREE from "three";
import { warmUp } from "../engine/gpuWarmup";
import { RECEIVE, reachOf } from "./referenceShade";

/**
 * The reference's shadow maps for its buildings in the walk (docs/campus.md "The reference's buildings"; issue #858): its
 * `pipeline.js` (Vb: r(), g(), drawNear, y()'s far map) and `campus.js` makeMaterial's depth materials, below its high
 * quality (its 'mid': a near map of 1024 px, a far one of 1024 on phones and 2048 on computers, the near one drawn again
 * every 18 m). Its programs (referenceOutdoor.ts) read both (`uNear`, `uFar`, sampler2DShadow, and `uNearM`, `uFarM`)
 * in their shadowAt(). Only the reference's own pieces cast into them; by day stage 38's relit surfaces and the members
 * read them too (referenceShade.ts: RECEIVE, bound here, and where its shadows can fall).
 *
 * Its programs take positions as the reference's world and their vertex stage moves them into the walk's
 * (`viewMatrix * uRefShiftM`), so the maps are drawn by cameras in the walk's space, at the reference's centres moved
 * by the shift, and their matrices take the reference's points: projection × view × the shift.
 *
 * Its pieces stream in and out (referenceStream.ts): the casters follow (refresh), those that came are added to the far
 * map as they come (pipeline.js addFar) and the near one is drawn again (its refresh); its trees and props, drawn many
 * times, are chosen for each map's camera before it's drawn (`choose`: campus.js flora.choose).
 */

/** pipeline.js O6 (its depthFragment): only cut-outs discard, the rest writes depth alone. */
const DEPTH_FRAGMENT = `precision highp float;in vec2 vUv;uniform sampler2D map;uniform float cut;void main(){
#ifdef CUT
#ifdef FAR
float e=vUv.x+vUv.y;if(e>.001&&e<1.999)
#endif
if(texture(map,vUv).a<cut)discard;
#endif
}`;

/** Vb's two cameras (left, right, top, bottom, near, far, in m) and how far up the sun they stand from what they look at. */
const FAR = { box: [-235, 235, 190, -190, 1, 900], away: 420 } as const;
const NEAR = { box: [-38, 38, 38, -38, 1, 400], away: 160 } as const;
/** y()'s far map looks at this point of the reference's space. */
const FAR_CENTRE = new THREE.Vector3(8, -6, 12);
/** campus.js createPipeline's options below its high quality: shadowSize, farSize (coarse: a phone), nearStep (m). */
const NEAR_SIZE = 1024, FAR_SIZE = { coarse: 1024, fine: 2048 }, NEAR_STEP = 18;

/** Vb r(): a map of `size` px, its 16-bit depth read through a comparison (sampler2DShadow, linear: 2×2 taps in one). */
function shadowTarget(size: number): THREE.WebGLRenderTarget {
  const depth = new THREE.DepthTexture(size, size, THREE.UnsignedShortType);
  depth.compareFunction = THREE.LessEqualCompare;
  depth.minFilter = depth.magFilter = THREE.LinearFilter;
  return new THREE.WebGLRenderTarget(size, size, { depthTexture: depth, format: THREE.RedFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
}

/**
 * campus.js makeMaterial: a material's depth-only copy (its vertex program, its side and uniforms, O6 for the fragment, with
 * only the switches they read), or none for one that casts no shadow (see-through, not writing depth, or its ridges).
 */
function depthMaterial(mat: THREE.ShaderMaterial): THREE.ShaderMaterial | null {
  if (mat.transparent || !mat.depthWrite || "ridgeMap" in mat.uniforms) return null;
  const cut = Number(mat.uniforms.cut?.value) > 0;
  const read = Object.entries({ ...mat.defines, DEPTH: 1, ...(cut ? { CUT: 1 } : {}) }).filter(([k]) => new RegExp(`\\b${k}\\b`).test(mat.vertexShader + DEPTH_FRAGMENT));
  const d = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms: mat.uniforms, side: mat.side, vertexShader: mat.vertexShader,
    defines: Object.fromEntries(read), fragmentShader: DEPTH_FRAGMENT,
  });
  d.colorWrite = false;
  d.name = `${mat.name} depth`;
  return d;
}

/** Its stand-in for a caster in the maps' scene: its model (an instanced one's placements too) with the depth material, where it stands. */
type StandIn = THREE.Mesh | THREE.InstancedMesh;

export class ReferenceShadows {
  /** What the maps are drawn from: a stand-in for every piece that casts (the pieces stay in the walk's scene). */
  private scene = new THREE.Scene();
  private casters = new Map<THREE.Mesh, StandIn>();
  private depths = new Map<THREE.ShaderMaterial, THREE.ShaderMaterial>();
  private far: THREE.WebGLRenderTarget;
  private near = shadowTarget(NEAR_SIZE);
  private farCam = new THREE.OrthographicCamera(...FAR.box);
  private nearCam = new THREE.OrthographicCamera(...NEAR.box);
  private farDue = true;
  /** The hour is a day's (stage 38 and the members take its shadows; the walk's Night is the game's own). */
  private byDay: boolean;
  /** She's on the campus (not in a minigame or a room drawn over it): receivers look only then. */
  private onCampus = true;
  /** Its programs have the sun's, sky's and ground's light that receivers need (referenceShade.ts). */
  private receives: boolean;
  /** Where the near map was drawn from (the walk's space); far off: drawn at the next update(). */
  private nearAt = new THREE.Vector3(1e9, 0, 0);
  private at = new THREE.Vector3();
  /** What the near map's camera saw when last drawn (the walk's space). */
  private nearFrustum = new THREE.Frustum();
  private sphere = new THREE.Sphere();
  /** A context lost and back: three makes the maps again, empty. */
  private restored = () => this.sunMoved();

  /**
   * `shared`: the uniforms all its programs share (the maps', the sun's, the shift's); `group`: its pieces, at the shift,
   * those that cast with a ShaderMaterial of theirs and no `userData.noShadow`; `byDay`: the hour it's lit for is a day's;
   * `choose`: its trees and props chosen for a map's camera (the walk's space) before it's drawn.
   */
  constructor(
    private renderer: THREE.WebGLRenderer, coarse: boolean, private shared: Record<string, { value: unknown }>, private group: THREE.Object3D,
    byDay: boolean, private choose: (mode: "near" | "far", camera: THREE.Camera) => void = () => {},
  ) {
    this.byDay = byDay;
    for (const k of ["uNear", "uFar", "uNearM", "uFarM", "uSunDir", "uLod", "uRefShiftM"]) if (!shared[k]) throw new Error(`campus-mirror's programs have no ${k}`);
    this.far = shadowTarget(coarse ? FAR_SIZE.coarse : FAR_SIZE.fine);
    this.scene.matrixWorldAutoUpdate = false;
    this.collect();
    // (made and cleared now, before they're bound: until a map is first drawn three binds a colour stand-in for its depth
    // texture, and every draw that reads it as a sampler2DShadow fails; receivers draw while the warm-up compiles, #1015)
    const was = renderer.getRenderTarget();
    for (const t of [this.near, this.far]) {
      renderer.setRenderTarget(t);
      renderer.clear();
    }
    renderer.setRenderTarget(was);
    shared.uNear.value = this.near.depthTexture;
    shared.uFar.value = this.far.depthTexture;
    // (until each is drawn its matrix puts every point outside it: in the sun; one matrix each from here)
    shared.uNearM.value = (shared.uNearM.value as THREE.Matrix4).clone();
    shared.uFarM.value = (shared.uFarM.value as THREE.Matrix4).clone();
    renderer.domElement.addEventListener("webglcontextrestored", this.restored);
    const bound = [["uRefNearM", "uNearM"], ["uRefFarM", "uFarM"], ["uRefSunDir", "uSunDir"], ["uRefSun", "uSun"], ["uRefSky", "uSky"], ["uRefGround", "uGround"], ["uRefShift", "uRefShift"]];
    this.receives = bound.every(([, own]) => shared[own]);
    if (!this.receives) console.warn("[campus] the reference's programs lack its light: its shadows stay on its own pieces");
    else {
      const r = RECEIVE;
      r.uRefNear.value = this.near.depthTexture;
      r.uRefFar.value = this.far.depthTexture;
      for (const [k, own] of bound) r[k].value = shared[own].value; // (the same vectors and matrices, set as its own are)
    }
    this.sunMoved();
  }

  /** The casters as the group has them now: stand-ins for those that came, those that went let go; returns those that came. */
  private collect(): StandIn[] {
    const came: StandIn[] = [], here = new Set<THREE.Mesh>();
    this.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || mesh.userData.noShadow || !(mesh.material instanceof THREE.ShaderMaterial)) return;
      here.add(mesh);
      if (this.casters.has(mesh)) return;
      let depth = this.depths.get(mesh.material);
      if (depth === undefined) {
        const made = depthMaterial(mesh.material);
        if (!made) return;
        this.depths.set(mesh.material, (depth = made));
      }
      const many = mesh as THREE.InstancedMesh;
      let standIn: StandIn;
      if (many.isInstancedMesh) {
        const s = new THREE.InstancedMesh(mesh.geometry, depth, 0);
        s.instanceMatrix = many.instanceMatrix;
        s.frustumCulled = many.frustumCulled;
        s.boundingSphere = many.boundingSphere;
        standIn = s;
      } else standIn = new THREE.Mesh(mesh.geometry, depth);
      standIn.matrixAutoUpdate = standIn.matrixWorldAutoUpdate = false;
      this.scene.add(standIn);
      this.casters.set(mesh, standIn);
      came.push(standIn);
    });
    for (const [mesh, standIn] of this.casters) {
      if (here.has(mesh)) continue;
      this.scene.remove(standIn);
      this.casters.delete(mesh);
    }
    return came;
  }

  /**
   * Pieces came, went or changed their level of detail (`changed`; pipeline.js refresh, addFar): the casters follow, those
   * that came are added to the far map (drawn over it, as it was drawn for the whole campus) and the near one is drawn
   * again if one of them is in it.
   */
  refresh(changed: readonly THREE.Object3D[]) {
    const came = this.collect();
    if (changed.some((o) => this.inNear(o))) this.nearAt.set(1e9, 0, 0);
    if (!came.length || this.farDue) return;
    const u = this.shared;
    u.uLod.value = 1;
    try {
      this.draw(this.far, this.farCam, null, 0, u.uFarM.value as THREE.Matrix4, false, new Set(came));
    } finally {
      u.uLod.value = 0;
    }
    this.reach(); // (what came casts where nothing did)
  }

  /** Whether a piece stands in what the near map's camera saw when last drawn (pipeline.js castsNear). */
  private inNear(o: THREE.Object3D): boolean {
    const mesh = o as THREE.Mesh, s = mesh.geometry?.boundingSphere;
    if (!s) return true;
    return this.nearFrustum.intersectsSphere(this.sphere.copy(s).applyMatrix4(mesh.matrixWorld));
  }

  /**
   * Compiles the depth programs for drawing into a map, as the walk warms its others (the renderer's target counts): those
   * of the casters in now, and of every material of `also` (pieces that stream in later), on stand-ins drawn singly and as
   * instances, with normals where its programs read them (referenceOutdoor.ts: `userData.normals`).
   */
  async warm(camera: THREE.Camera, stop: () => boolean, also: THREE.ShaderMaterial[] = []): Promise<void> {
    const stand = new THREE.BufferGeometry(), standN = new THREE.BufferGeometry(), ins = new THREE.Group();
    stand.setAttribute("position", new THREE.BufferAttribute(new Float32Array(9), 3));
    standN.setAttribute("position", stand.getAttribute("position"));
    standN.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(9), 3));
    for (const mat of also) {
      let depth = this.depths.get(mat);
      if (depth === undefined) {
        const made = depthMaterial(mat);
        if (!made) continue;
        this.depths.set(mat, (depth = made));
      }
      const geo = mat.userData.normals ? standN : stand;
      for (const o of [new THREE.Mesh(geo, depth), new THREE.InstancedMesh(geo, depth, 1)]) {
        o.frustumCulled = false;
        ins.add(o);
      }
    }
    this.scene.add(ins);
    ins.updateMatrixWorld(true);
    const was = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.far);
    const done = warmUp(this.renderer, this.scene, camera, this.scene, { stop }); // (it compiles before its first wait)
    this.renderer.setRenderTarget(was);
    try {
      await done;
    } finally {
      this.scene.remove(ins);
      for (const o of ins.children) (o as THREE.InstancedMesh).dispose?.();
      stand.dispose();
      standN.dispose();
    }
  }

  /** The sun moved (pipeline.js setMood: both maps drawn anew); `byDay`: an hour of the day's, not the walk's Night. */
  sunMoved(byDay = this.byDay) {
    this.farDue = true;
    this.byDay = byDay;
    RECEIVE.uRefDawn.value = this.shared.uDawn?.value ?? 0;
    RECEIVE.uRefDusk.value = this.shared.uDusk?.value ?? 0;
    RECEIVE.uRefReachN.value = 0; // (until the far map is drawn for it)
  }

  /**
   * Each frame, before the picture (pipeline.js render()): the far map after the sun moved, the near one round the camera
   * once it's come NEAR_STEP from where that was drawn.
   */
  update(camera: THREE.Camera, onCampus: boolean) {
    const u = this.shared, shift = u.uRefShiftM.value as THREE.Matrix4;
    if (onCampus !== this.onCampus) {
      this.onCampus = onCampus;
      if (!this.farDue) this.reach();
    }
    if (this.farDue) {
      this.farDue = false;
      // (y(): the whole campus, every piece, the details hidden as small included, as campus.js flora.choose('far') shows them)
      u.uLod.value = 1;
      try {
        this.draw(this.far, this.farCam, this.at.copy(FAR_CENTRE).applyMatrix4(shift), FAR.away, u.uFarM.value as THREE.Matrix4, false);
      } finally {
        u.uLod.value = 0;
      }
      this.nearAt.set(1e9, 0, 0);
      this.reach();
    }
    camera.getWorldPosition(this.at);
    if (this.nearAt.distanceTo(this.at) > NEAR_STEP) {
      this.nearAt.copy(this.at);
      this.draw(this.near, this.nearCam, this.at, NEAR.away, u.uNearM.value as THREE.Matrix4, true);
    }
  }

  /** Where on the campus its shadows can fall now (referenceShade.ts reachOf), by day; none at night. */
  private reach() {
    const spheres: THREE.Sphere[] = [];
    if (this.byDay && this.onCampus && this.receives) {
      for (const mesh of this.casters.keys()) {
        if (mesh.name === "land") continue; // (culled details too: the far map has them)
        const many = mesh as THREE.InstancedMesh;
        if (many.isInstancedMesh && many.count === 0) continue;
        // (an instanced one: all its placements; else its model's)
        if (many.isInstancedMesh && !many.boundingSphere) many.computeBoundingSphere();
        const s = many.isInstancedMesh ? many.boundingSphere : mesh.geometry.boundingSphere;
        if (s) spheres.push(s.clone().applyMatrix4(mesh.matrixWorld));
      }
    }
    const boxes = reachOf(spheres, this.shared.uSunDir.value as THREE.Vector3);
    const out = RECEIVE.uRefReach.value as THREE.Vector4[];
    boxes.forEach((b, i) => out[i].copy(b));
    RECEIVE.uRefReachN.value = boxes.length;
  }

  /**
   * Vb g(): the casters into `target` by `cam`, `away` m up the sun from `centre` (the walk's space; null: where it last
   * stood); `matrix` takes the reference's points into it. `only`: just those, drawn over what's there (addFar).
   */
  private draw(target: THREE.WebGLRenderTarget, cam: THREE.OrthographicCamera, centre: THREE.Vector3 | null, away: number, matrix: THREE.Matrix4, near: boolean, only: Set<StandIn> | null = null) {
    if (centre) {
      cam.position.copy(centre).addScaledVector(this.shared.uSunDir.value as THREE.Vector3, away);
      cam.up.set(0, 1, 0);
      cam.lookAt(centre);
      cam.updateMatrixWorld();
    }
    // (its trees and props for this camera, in the reference's space; then the view's again at the next update)
    if (!only) this.choose(near ? "near" : "far", cam);
    for (const [mesh, standIn] of this.casters) {
      standIn.matrixWorld.copy(mesh.matrixWorld);
      standIn.geometry = mesh.geometry; // (its level of detail now)
      const many = mesh as THREE.InstancedMesh;
      if (many.isInstancedMesh) (standIn as THREE.InstancedMesh).count = many.count;
      // (the near map: details hidden as far or small stay out)
      standIn.visible = (!only || only.has(standIn)) && (!near || mesh.visible) && (!many.isInstancedMesh || many.count > 0);
    }
    const r = this.renderer, was = r.getRenderTarget(), clears = r.autoClear;
    r.setRenderTarget(target);
    if (!only) r.clear();
    r.autoClear = false;
    try {
      r.render(this.scene, cam);
    } finally {
      r.autoClear = clears;
      r.setRenderTarget(was);
    }
    if (only) return;
    const pv = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    if (near) this.nearFrustum.setFromProjectionMatrix(pv);
    matrix.copy(pv).multiply(this.shared.uRefShiftM.value as THREE.Matrix4);
  }

  dispose() {
    this.renderer.domElement.removeEventListener("webglcontextrestored", this.restored);
    if (RECEIVE.uRefNear.value === this.near.depthTexture) { // (not another stage's, made since)
      RECEIVE.uRefReachN.value = 0;
      RECEIVE.uRefNear.value = RECEIVE.uRefFar.value = null;
    }
    for (const t of [this.far, this.near]) {
      t.depthTexture?.dispose();
      t.dispose();
    }
    for (const d of this.depths.values()) d.dispose();
    this.scene.clear();
  }
}
