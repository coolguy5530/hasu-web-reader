/**
 * The player character ("otaku mode"): idol-live-house-simulator.ai.studio's player in the Fes×LIVE
 * venue. PlayerState (state.ts) runs the site's actions and pose; this puts the pose on its rig (rig.ts),
 * lights the penlights, stands it at the venue's front row (placement.ts) and, while one of the player
 * views is on, places the camera like the site's updateCamera.
 *
 * It runs on wall-clock time (LiveStage passes its frame dt), so it keeps cheering while the live is
 * paused, as the site's player does.
 */
import * as THREE from "three";
import { disposeTree, firstPersonArms, otakuRig, UO_HEX, type FirstPersonArms, type OtakuRig } from "./rig";
import { PLAIN_SPOT, type PlayerSpot } from "./placement";
import { PlayerSfx } from "./sfx";
import { PlayerState, type PlayerCamera, type PlayerHudState } from "./state";

const _col = new THREE.Color();
const _goal = new THREE.Vector3();
const _look = new THREE.Vector3();
const damp = THREE.MathUtils.damp;
/** The scene's plain-look lights (LiveStage's hemisphere + sun) are brighter than the site's toned-down hall. */
const BODY_LIGHT = 0.7;
/** HUD snapshots between state changes (the site pushes every 0.06 s). */
const HUD_INTERVAL = 0.06;

export class LivePlayer {
  readonly state = new PlayerState();
  readonly sfx = new PlayerSfx();
  private rig: OtakuRig;
  private fp: FirstPersonArms;
  /** The penlight's light on the player itself (playerPenlightPoint) and the 光害 flash above (kougaiSkyFlash). */
  private penLight: THREE.PointLight;
  private skyFlash: THREE.PointLight;
  /** Everything the player draws (rig, first-person arms, its lights): hidden as one. */
  readonly group = new THREE.Group();
  private spot: PlayerSpot = PLAIN_SPOT;
  private thirdCamPos = new THREE.Vector3();
  private thirdCamLook = new THREE.Vector3();
  /** The camera mode last placed: a player view entered from the viewer's camera starts settled. */
  private placedMode: PlayerCamera | null = null;
  private hudClock = 0;
  /** The last HUD state sent (emit). */
  private hudKey = "";
  private listeners = new Set<(s: PlayerHudState) => void>();
  /** The song's light on the members (LiveStage.memberLightLevel), eased. */
  private light = 1;

  constructor(private scene: THREE.Scene) {
    const hex = this.state.penlightHex;
    this.rig = otakuRig(hex);
    this.fp = firstPersonArms(hex);
    this.penLight = new THREE.PointLight(hex, 0, 6.5, 1.6);
    this.skyFlash = new THREE.PointLight(hex, 0, 22, 1.2);
    this.group.add(this.rig.root, this.fp.root, this.penLight, this.skyFlash);
    scene.add(this.group);
    this.state.onSfx = (s) => this.sfx.play(s);
    this.syncProps();
    this.place(PLAIN_SPOT);
  }

  dispose() {
    this.scene.remove(this.group);
    disposeTree(this.rig.root);
    disposeTree(this.fp.root);
    this.penLight.dispose();
    this.skyFlash.dispose();
    this.sfx.dispose();
    this.listeners.clear();
  }

  /** Stand at a venue's front row (or the plain floor's spot). */
  place(spot: PlayerSpot) {
    this.spot = spot;
    this.rig.root.position.set(spot.x, spot.floor, spot.z);
    this.state.setCeiling(spot.ceiling);
    if (this.state.y > this.state.impaleY) this.state.respawn();
    this.placedMode = null; // re-settle a player view
  }

  get cameraMode(): PlayerCamera | null {
    return this.state.cameraMode;
  }

  setPenlightColor(hex: number) {
    this.state.penlightHex = hex;
    this.state.changed = true;
    this.syncProps();
  }

  subscribe(fn: (s: PlayerHudState) => void): () => void {
    this.listeners.add(fn);
    fn(this.state.hud());
    return () => this.listeners.delete(fn);
  }

  /**
   * One frame: step the state, pose the rig, light the penlights. lightLevel is the song's light on the
   * members (1 = ChLight in full), so the player dims with them.
   */
  update(dt: number, lightLevel: number) {
    const s = this.state;
    s.update(dt);
    const p = s.pose;
    const r = this.rig;
    r.root.rotation.y = s.yaw;
    r.body.position.y = Math.max(0, s.y + p.bodyYOffset);
    r.body.rotation.x = p.bodyRotX;
    r.body.rotation.z = p.bodyRotZ;
    r.head.rotation.set(p.headRotX, 0, p.headRotZ);
    r.leftLeg.rotation.x = p.leftLegFlex;
    r.leftKnee.rotation.x = p.leftKneeFlex;
    r.rightLeg.rotation.x = p.rightLegFlex;
    r.rightKnee.rotation.x = p.rightKneeFlex;
    r.leftArm.rotation.set(p.lShX, 0, p.lShZ);
    r.leftElbow.rotation.set(p.lElX, 0, p.lElZ);
    r.rightArm.rotation.set(p.rShX, 0, p.rShZ);
    r.rightElbow.rotation.set(p.rElX, 0, p.rElZ);
    r.leftPen.rotation.set(p.tpLeftPenRotX, 0, p.tpLeftPenRotZ);
    r.rightPen.rotation.set(p.tpRightPenRotX, 0, p.tpRightPenRotZ);
    r.shadow.scale.setScalar(Math.max(0.45, 1 - s.y * 0.2));
    r.shadow.material.opacity = Math.max(0.18, 0.55 - s.y * 0.14);
    r.root.visible = s.cameraMode !== "first";
    // the first-person arms only while that view has the camera (applyCamera shows them; the viewer's own
    // camera doesn't call it)
    if (s.cameraMode !== "first") this.fp.root.visible = false;

    // penlight glow (updatePlayer): brighter with 光害 (k) and UO (u)
    const k = s.kougai, u = s.uo;
    const plain = s.playMode !== "kougai" && s.hasPenlight && s.uoMode === "none" ? 1 : 0;
    _col.setHex(s.playMode !== "kougai" && u > 0.05 ? UO_HEX : s.penlightHex);
    this.penLight.color.copy(_col);
    this.skyFlash.color.copy(_col);
    const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw);
    const base = this.rig.root.position;
    this.penLight.position.set(base.x + fx * 0.22, base.y + s.y + 1.98, base.z + fz * 0.22);
    this.penLight.intensity = k * 76 + u * 22 + plain * 1.8;
    this.penLight.distance = 6 + k * 20 + u * 7.5;
    this.skyFlash.position.set(base.x, base.y + Math.min(s.impaleY + 0.35, s.y + 3.4), base.z);
    this.skyFlash.intensity = k * 58 + u * 4.5;
    const emissive = 2.4 + k * 12 + u * 5.2;
    const halo = 0.2 + k * 0.76 + u * 0.38;
    const hs = 1 + k * 2.6 + u * 1.15;
    const hy = 1 + k * 0.5 + u * 0.25;
    for (const set of [this.rig, this.fp]) {
      set.leftBlade.emissiveIntensity = set.rightBlade.emissiveIntensity = emissive;
      for (const h of [set.leftHalo, set.rightHalo]) {
        h.material.opacity = halo;
        h.scale.set(hs, hy, hs);
      }
      set.fan.glow.opacity = 0.25 + k * 0.52;
    }

    // dim the body with the song's lighting, like the members (their toon floor is the ambient, ~0.2)
    this.light = damp(this.light, Math.max(0.2, Math.min(1, lightLevel)), 6, dt);
    const lit = BODY_LIGHT * this.light;
    for (const set of [this.rig.lit, this.fp.lit]) for (const { mat, base: c } of set) mat.color.copy(c).multiplyScalar(lit);

    if (s.changed) {
      this.syncProps();
      s.changed = false;
      this.emit();
    } else if ((this.hudClock += dt) >= HUD_INTERVAL) this.emit();
  }

  /** The HUD's state to its listeners, when it changed (checked every HUD_INTERVAL, and on a state change). */
  private emit() {
    this.hudClock = 0;
    const h = this.state.hud();
    const key = JSON.stringify(h);
    if (key === this.hudKey) return;
    this.hudKey = key;
    for (const fn of this.listeners) fn(h);
  }

  /** Which penlights each hand shows, their colour and pose (syncPlayerPropVisibility). */
  private syncProps() {
    const p = this.state.props();
    _col.setHex(p.hex);
    for (const set of [this.rig, this.fp]) {
      set.rightPen.visible = p.right;
      set.leftPen.visible = p.left;
      set.fan.group.visible = p.fan;
      for (const b of [set.leftBlade, set.rightBlade]) {
        b.color.copy(_col);
        b.emissive.copy(_col);
      }
      set.leftHalo.material.color.copy(_col);
      set.rightHalo.material.color.copy(_col);
      set.fan.glow.color.setHex(this.state.penlightHex);
    }
  }

  /**
   * Place the camera for the current player view (updateCamera), after update(). The first-person arms
   * follow it. Returns false for the viewer's own camera (cameraMode null).
   */
  applyCamera(camera: THREE.PerspectiveCamera, dt: number): boolean {
    const s = this.state;
    const mode = s.cameraMode;
    this.fp.root.visible = false;
    if (!mode) {
      this.placedMode = null;
      return false;
    }
    const sp = this.spot;
    const settle = this.placedMode === null;
    this.placedMode = mode;
    if (Math.abs(camera.fov - s.fov) > 0.05) {
      camera.fov = s.fov;
      camera.updateProjectionMatrix();
    }
    camera.up.set(0, 1, 0);
    const rolling = s.playMode === "tadou" && s.isRolling;
    const impaled = s.playMode === "tadou" && s.tobipo === "impaled";
    if (mode === "first") {
      const shake = rolling && !impaled ? Math.sin(s.time * 18) * 0.012 : 0;
      const pitch = impaled ? Math.min(0.65, s.pitch + 0.24) : rolling ? Math.min(1.15, s.pitch + 0.68) : s.pitch;
      camera.position.set(sp.x + shake, sp.floor + s.firstCamJumpY + s.eyeHeight, sp.z);
      camera.rotation.set(pitch, s.yaw, s.rollCam, "YXZ");
      this.placeArms(camera);
      return true;
    }
    if (mode === "stage") {
      // on the stage, 1.65 m behind its front edge (the site's -10.25 against a lip at -8.6), facing the audience
      camera.position.set(0, sp.stageY + 1.48, sp.edgeZ - 1.65);
      camera.rotation.set(s.stagePitch, s.stageYaw, 0, "YXZ");
      return true;
    }
    const sin = Math.sin(s.yaw), cos = Math.cos(s.yaw);
    let ox: number, oz: number, height: number, lookAhead: number, lookY: number;
    const anchor = s.thirdCamAnchorY;
    if (mode === "wide") {
      const d = rolling ? 10.2 : 9.4;
      ox = sin * d;
      oz = cos * d;
      height = rolling ? 4 : 3.85;
      lookAhead = rolling ? 0.6 : 1.1;
      lookY = anchor + (rolling ? 0.8 : 1.2) + s.pitch * 1.4;
    } else if (mode === "side") {
      const a = s.yaw - Math.PI * 0.75;
      const d = rolling ? 3.75 : 3.15;
      ox = Math.sin(a) * d;
      oz = Math.cos(a) * d;
      height = rolling ? 2 : 1.88;
      lookAhead = rolling ? -0.55 : 0;
      lookY = anchor + (rolling ? 0.35 : 1.05) + s.pitch * 0.9;
    } else {
      const d = rolling ? 4.45 : 3.25;
      ox = sin * d;
      oz = cos * d;
      height = rolling ? 2.35 : 2.05;
      lookAhead = rolling ? 0.15 : 1.5;
      lookY = anchor + (rolling ? 0.48 : 1.35) + s.pitch * 1.2;
    }
    let lx = sp.x - sin * lookAhead, lz = sp.z - cos * lookAhead;
    if (impaled) {
      lx = sp.x;
      lz = sp.z;
      lookY = s.y + 0.85;
    }
    // inside the hall: not over the stage, under the ceiling (the site clamps to its room)
    const top = sp.ceiling !== null ? Math.max(1, sp.ceiling - 0.8) : s.impaleY + 2;
    const camY = impaled
      ? THREE.MathUtils.clamp(s.y - 1.45 - s.pitch * 1.4, 1.2, s.impaleY + 0.6)
      : THREE.MathUtils.clamp(anchor + height - s.pitch * 1.4, 0.75, Math.max(top, s.y + 1));
    // our front row is 0.8 m from the stage, not the site's 5 m: a camera above the stage floor may come out
    // over the stage (the side view, in front of the face); one below it stays clear of the stage's front wall
    const nearZ = sp.floor + camY > sp.stageY + 0.3 ? sp.edgeZ - 3 : sp.edgeZ + 0.5;
    _goal.set(
      THREE.MathUtils.clamp(sp.x + ox, sp.x - 12, sp.x + 12),
      sp.floor + camY,
      THREE.MathUtils.clamp(sp.z + oz, nearZ, sp.z + 20),
    );
    _look.set(lx, sp.floor + lookY, lz);
    if (settle) {
      this.thirdCamPos.copy(_goal);
      this.thirdCamLook.copy(_look);
    } else {
      this.thirdCamPos.set(damp(this.thirdCamPos.x, _goal.x, 10, dt), damp(this.thirdCamPos.y, _goal.y, 10, dt), damp(this.thirdCamPos.z, _goal.z, 10, dt));
      this.thirdCamLook.lerp(_look, 1 - Math.exp(-12 * dt));
    }
    camera.position.copy(this.thirdCamPos);
    camera.lookAt(this.thirdCamLook);
    return true;
  }

  /** The first-person arms in camera space (the site parents them to its camera; ours isn't in the scene). */
  private placeArms(camera: THREE.PerspectiveCamera) {
    const s = this.state;
    const v = s.fpVisible;
    const a = this.fp;
    const p = s.pose;
    camera.updateMatrixWorld();
    a.root.position.copy(camera.position);
    a.root.quaternion.copy(camera.quaternion);
    a.root.visible = v.root;
    a.leftArm.visible = v.left;
    a.rightArm.visible = v.right;
    a.leftArm.position.set(p.fpLx, p.fpLy, p.fpLz);
    a.leftArm.rotation.set(p.fpLrx, 0, p.fpLrz);
    a.rightArm.position.set(p.fpRx, p.fpRy, p.fpRz);
    a.rightArm.rotation.set(p.fpRrx, 0, p.fpRrz);
    if (s.playMode !== "kougai") {
      a.leftPen.rotation.set(0, 0, p.fpLeftPenRotZ);
      a.rightPen.rotation.set(0, 0, p.fpRightPenRotZ);
    }
  }
}
