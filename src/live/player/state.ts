/**
 * The player's actions, physics and pose: idol-live-house-simulator.ai.studio's engine (`Vd` in
 * the site's index.pretty.js: startJump … updatePlayer, updateCamera's smoothing), ported
 * as plain math so it runs without a renderer (scripts/check_live_player.mjs steps it headlessly).
 * player.ts puts the pose on the rig and the camera in the venue.
 *
 * Units are metres and seconds; heights are above the player's floor. The rig faces -z (the stage).
 * Behaviour is the site's, constants included (jump 5.4 m/s with a 0.147 s hold window and gravity 72;
 * 跳びポ crouch 0.5 s, launch 11.42 m/s, gravity 32, …), with two changes for the venues here: the
 * ceiling the 跳びポ super launch sticks in is the venue's (the site's hall is 6.4 m tall), and the
 * 光害 mode (`kougai`), which the site implements but never lets you reach, is a toggle.
 */

export type SubAction = "none" | "clap" | "highClap" | "aiai" | "handsUp";
export type UoMode = "none" | "hold" | "spin";
export type Tobipo = "idle" | "crouch" | "airborne" | "superLaunch" | "impaled";
export type PlayMode = "tadou" | "kougai";
export type PlayerCamera = "first" | "third" | "wide" | "side" | "stage";
export const PLAYER_CAMERAS: PlayerCamera[] = ["first", "third", "wide", "side", "stage"];
export type Sfx = "jump" | "land" | "roll" | "kougai";

/** The site's 35 pose channels: body, head, legs, third-person arms, first-person arms, penlights. */
export interface Pose {
  bodyYOffset: number; bodyRotX: number; bodyRotZ: number; headRotX: number; headRotZ: number;
  leftLegFlex: number; leftKneeFlex: number; rightLegFlex: number; rightKneeFlex: number;
  lShX: number; lShZ: number; lElX: number; lElZ: number; rShX: number; rShZ: number; rElX: number; rElZ: number;
  fpLx: number; fpLy: number; fpLz: number; fpLrx: number; fpLrz: number;
  fpRx: number; fpRy: number; fpRz: number; fpRrx: number; fpRrz: number;
  tpLeftPenRotX: number; tpLeftPenRotZ: number; tpRightPenRotX: number; tpRightPenRotZ: number;
  fpLeftPenRotZ: number; fpRightPenRotZ: number;
}

/** The rest pose (the site's initial fromPose): forearms forward at the chest. */
const REST: Pose = {
  bodyYOffset: 0, bodyRotX: 0, bodyRotZ: 0, headRotX: 0, headRotZ: 0,
  leftLegFlex: 0, leftKneeFlex: 0, rightLegFlex: 0, rightKneeFlex: 0,
  lShX: 0.54, lShZ: 0.06, lElX: 1.48, lElZ: 0.16, rShX: 0.54, rShZ: -0.06, rElX: 1.48, rElZ: -0.16,
  fpLx: -0.22, fpLy: -0.48, fpLz: -0.45, fpLrx: -0.25, fpLrz: 0.08,
  fpRx: 0.22, fpRy: -0.48, fpRz: -0.45, fpRrx: -0.25, fpRrz: -0.08,
  tpLeftPenRotX: -2.65, tpLeftPenRotZ: 0, tpRightPenRotX: -2.65, tpRightPenRotZ: 0, fpLeftPenRotZ: 0, fpRightPenRotZ: 0,
};
const KEYS = Object.keys(REST) as (keyof Pose)[];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** three's MathUtils.damp: frame-rate independent exponential approach. */
const damp = (x: number, y: number, lambda: number, dt: number) => lerp(x, y, 1 - Math.exp(-lambda * dt));

/** BPM presets and range of the site's slider. */
export const BPM_PRESETS = [100, 128, 148, 175, 200];
export const BPM_MIN = 60;
export const BPM_MAX = 220;
/** Where the 跳びポ super launch stops without a ceiling above (open-air venues): it flies off. */
export const SKY_LIMIT = 25;
/** The site's hall: ceiling 6.4 m, impaled at 5.25 m (the head through the ceiling). */
const HEAD_THROUGH = 6.4 - 5.25;

/** What the HUD shows (the site's pushHud). */
export interface PlayerHudState {
  cameraMode: PlayerCamera | null;
  playMode: PlayMode;
  bpm: number;
  activeSubAction: SubAction;
  uoMode: UoMode;
  hasPenlight: boolean;
  isRolling: boolean;
  isTobipo: boolean;
  isCeilingDead: boolean;
  /** Stuck in the sky rather than a ceiling (no ceiling above). */
  inSky: boolean;
  isAirborne: boolean;
  leftHandActive: boolean;
  leftHandUp: number;
  rightHandActive: boolean;
  rightHandUp: number;
  penlightHex: number;
  /** The 光害 glow, 0..1 (eased): the HUD washes the view in the penlight's colour (the site raises its exposure). */
  kougaiGlow: number;
}

export class PlayerState {
  // physics (height above the floor)
  y = 0;
  vy = 0;
  private jumpHoldActive = false;
  private jumpHoldElapsed = 0;
  /** Where the super launch sticks: the venue's ceiling minus the head, or SKY_LIMIT. */
  impaleY = 5.25;
  inSky = false;
  // look
  yaw = 0;
  pitch = 0.1;
  stageYaw = Math.PI;
  stagePitch = -0.15;
  /** Held look keys: -1, 0 or 1 each (←/Q is +1 yaw, ↑ is +1 pitch). */
  yawInput = 0;
  pitchInput = 0;
  cameraMode: PlayerCamera | null = "third";
  // modes
  playMode: PlayMode = "tadou";
  bpm = 148;
  beatPhase = 0;
  penlightHex = 0xf9a8d4;
  kougai = 0;
  uo = 0;
  private leftHandActive = false;
  private leftHandUpTarget = 0;
  leftHandBlend = 0;
  private leftHandUpSmooth = 0;
  private rightHandActive = false;
  private rightHandUpTarget = 0;
  rightHandBlend = 0;
  private rightHandUpSmooth = 0;
  activeSubAction: SubAction = "none";
  uoMode: UoMode = "none";
  hasPenlight = false;
  isRolling = false;
  rollAngle = 0;
  private clapHoldActive = false;
  private clapSingleTimer = 0;
  private clapHoldPhase = Math.PI;
  tobipo: Tobipo = "idle";
  private tobipoCrouchTimer = 0;
  impaledTimer = 0;
  /** Seconds since start: the clock the site's wobbles (sin(25 t), …) run on. */
  time = 0;
  // pose blending
  private lastPoseKey = "";
  private lastTobipoForPose: Tobipo = "idle";
  private lastRollingForPose = false;
  private lastSubActionForPose: SubAction = "none";
  private poseBlend = 1;
  private poseBlendDur = 0.2;
  private fromPose: Pose = { ...REST };
  private targetPose: Pose = { ...REST };
  readonly pose: Pose = { ...REST };
  // first-person arms
  fpVisible = { root: false, left: false, right: false };
  private fpLeftVisTimer = 0;
  private fpRightVisTimer = 0;
  // camera smoothing (updateCamera)
  eyeHeight = 1.62;
  fov = 72;
  rollCam = 0;
  firstCamJumpY = 0;
  thirdCamAnchorY = 0;
  /** Beat-tap times (performance clock, s) for tap tempo. */
  private taps: number[] = [];
  /** A state change the HUD should see now (pushHud(true)); the owner reads and clears it. */
  changed = true;
  onSfx: ((s: Sfx) => void) | null = null;

  private push() {
    this.changed = true;
  }
  private sfx(s: Sfx) {
    this.onSfx?.(s);
  }
  private get locked() {
    return this.tobipo === "superLaunch" || this.tobipo === "impaled";
  }

  /** The venue's ceiling height above the floor, or null for open air. */
  setCeiling(height: number | null) {
    this.inSky = height === null || height - HEAD_THROUGH > SKY_LIMIT;
    this.impaleY = this.inSky ? SKY_LIMIT : Math.max(2.5, height! - HEAD_THROUGH);
  }

  setPlayMode(mode: PlayMode) {
    if (this.playMode === mode) return;
    this.playMode = mode;
    if (mode === "kougai") {
      this.activeSubAction = "none";
      this.uoMode = "none";
      this.hasPenlight = false;
      this.isRolling = false;
      this.clapHoldActive = false;
      this.clapSingleTimer = 0;
      this.tobipo = "idle";
      this.tobipoCrouchTimer = 0;
      this.impaledTimer = 0;
      this.leftHandActive = this.rightHandActive = false;
      this.leftHandUpTarget = this.rightHandUpTarget = 0;
      this.jumpHoldActive = false;
      this.rollAngle = 0;
      this.y = 0;
      this.vy = 0;
      this.sfx("kougai");
    }
    this.push();
  }
  toggleKougai() {
    this.setPlayMode(this.playMode === "kougai" ? "tadou" : "kougai");
  }

  setBpm(bpm: number) {
    const b = Math.round(clamp(bpm, BPM_MIN, BPM_MAX));
    if (b === this.bpm) return;
    this.bpm = b;
    this.push();
  }

  /** Tap tempo: the BPM from the taps' mean interval (the last 8, within 2 s of each other), on the beat from now. */
  tap(nowSec: number) {
    if (this.taps.length && nowSec - this.taps[this.taps.length - 1] > 2) this.taps = [];
    this.taps.push(nowSec);
    if (this.taps.length > 8) this.taps.shift();
    this.beatPhase = 0; // this tap is a beat: the curve peaks at phase 0
    this.clapHoldPhase = 0;
    if (this.taps.length >= 2) {
      const span = this.taps[this.taps.length - 1] - this.taps[0];
      this.setBpm((60 * (this.taps.length - 1)) / span);
    }
    this.push();
  }

  startJump() {
    if (this.playMode !== "tadou") return;
    if (this.tobipo === "crouch" || this.tobipo === "airborne") {
      this.tobipo = "superLaunch";
      this.tobipoCrouchTimer = 0;
      this.vy = clamp(this.vy, 1.8, 2.5);
      this.jumpHoldActive = false;
      this.sfx("jump");
      this.push();
    } else if (this.tobipo === "impaled") {
      if (this.impaledTimer >= 2.5) this.respawn();
    } else if (this.tobipo !== "superLaunch" && this.y <= 0.03) {
      this.vy = 5.4;
      this.jumpHoldActive = true;
      this.jumpHoldElapsed = 0;
      this.sfx("jump");
      this.push();
    }
  }
  endJump() {
    this.jumpHoldActive = false;
  }
  respawn() {
    this.tobipo = "idle";
    this.tobipoCrouchTimer = 0;
    this.impaledTimer = 0;
    this.y = 0;
    this.vy = 0;
    this.firstCamJumpY = 0;
    this.thirdCamAnchorY = 0;
    this.jumpHoldActive = false;
    this.push();
  }

  /** A hand pad: pushed forward while active, up01 from forward (0) to straight up (1). */
  setHand(side: "left" | "right", active: boolean, up01 = 0) {
    // a release always gets through: a hand let go mid super launch would stay out after the respawn
    if (this.playMode !== "tadou" || (active && this.locked)) return;
    const up = clamp(up01, 0, 1);
    if (side === "left") {
      this.leftHandActive = active;
      this.leftHandUpTarget = active ? up : 0;
    } else {
      this.rightHandActive = active;
      this.rightHandUpTarget = active ? up : 0;
    }
    this.push();
  }
  toggleRolling() {
    if (this.playMode !== "tadou" || this.locked) return;
    this.isRolling = !this.isRolling;
    if (this.isRolling) this.sfx("roll");
    else this.rollAngle = 0;
    this.push();
  }
  toggleTobipo() {
    if (this.playMode !== "tadou") return;
    if (this.tobipo === "impaled") this.respawn();
    else if (this.tobipo === "idle") {
      if (this.y <= 0.03) {
        this.tobipo = "crouch";
        this.tobipoCrouchTimer = 0;
        this.push();
      }
    } else if (this.tobipo !== "superLaunch") {
      this.tobipo = "idle";
      this.tobipoCrouchTimer = 0;
      this.push();
    }
  }
  togglePenlight() {
    if (this.playMode !== "tadou") return;
    this.hasPenlight = !this.hasPenlight;
    this.push();
  }
  startClap() {
    if (this.playMode !== "tadou" || this.locked) return;
    this.activeSubAction = "clap";
    this.clapHoldActive = true;
    this.clapSingleTimer = 0.001;
    this.push();
  }
  endClap() {
    this.clapHoldActive = false;
    if (this.activeSubAction === "clap" && this.clapSingleTimer === 0) {
      this.activeSubAction = "none";
      this.push();
    }
  }
  cycleUo() {
    if (this.playMode !== "tadou" || this.locked) return;
    this.uoMode = this.uoMode === "none" ? "hold" : this.uoMode === "hold" ? "spin" : "none";
    this.push();
  }
  toggleSubAction(a: Exclude<SubAction, "none" | "clap">) {
    if (this.playMode !== "tadou" || this.locked) return;
    this.clapHoldActive = false;
    this.clapSingleTimer = 0;
    this.activeSubAction = this.activeSubAction === a ? "none" : a;
    this.push();
  }
  setCameraMode(mode: PlayerCamera | null) {
    if (this.cameraMode === mode) return;
    this.cameraMode = mode;
    if (mode === "stage") {
      this.stageYaw = Math.PI;
      this.stagePitch = -0.15;
    }
    this.push();
  }
  cycleCamera() {
    const i = this.cameraMode ? PLAYER_CAMERAS.indexOf(this.cameraMode) : -1;
    this.setCameraMode(PLAYER_CAMERAS[(i + 1) % PLAYER_CAMERAS.length]);
  }
  /** Drag to look (the site's 0.0046 rad per pixel). */
  look(dx: number, dy: number) {
    const k = 0.0046;
    if (this.cameraMode === "stage") {
      this.stageYaw -= dx * k;
      this.stagePitch = clamp(this.stagePitch - dy * k, -0.75, 0.55);
    } else {
      this.yaw -= dx * k;
      this.pitch = clamp(this.pitch - dy * k, -0.85, 0.92);
    }
  }

  /** Which penlights the hands show and in what colour (syncPlayerPropVisibility). */
  props(): { right: boolean; left: boolean; fan: boolean; spin: boolean; hex: number } {
    const kougai = this.playMode === "kougai";
    const hold = !kougai && this.uoMode === "hold";
    const spin = !kougai && this.uoMode === "spin";
    return {
      right: (!kougai && this.hasPenlight && !(hold || spin)) || hold || spin,
      left: spin,
      fan: kougai,
      spin,
      hex: hold || spin ? 0xff8c00 : this.penlightHex,
    };
  }

  hud(): PlayerHudState {
    return {
      cameraMode: this.cameraMode, playMode: this.playMode, bpm: this.bpm, activeSubAction: this.activeSubAction,
      uoMode: this.uoMode, hasPenlight: this.hasPenlight, isRolling: this.isRolling,
      isTobipo: this.tobipo === "crouch" || this.tobipo === "airborne" || this.tobipo === "superLaunch",
      isCeilingDead: this.tobipo === "impaled" && this.impaledTimer >= 2, inSky: this.inSky, isAirborne: this.y > 0.08,
      leftHandActive: this.leftHandActive, leftHandUp: this.leftHandUpTarget,
      rightHandActive: this.rightHandActive, rightHandUp: this.rightHandUpTarget, penlightHex: this.penlightHex,
      kougaiGlow: this.kougai,
    };
  }

  /** One frame (the site's tick: beat, updatePlayer, updateCamera's smoothing). dt is capped at 0.05 s like the site's. */
  update(dtIn: number) {
    const dt = Math.min(dtIn, 0.05);
    this.time += dt;
    const t = this.time;
    this.beatPhase += dt * (this.bpm / 60) * Math.PI * 2;
    if (this.yawInput) {
      if (this.cameraMode === "stage") this.stageYaw += this.yawInput * 2.1 * dt;
      else this.yaw += this.yawInput * 2.1 * dt;
    }
    if (this.pitchInput) {
      if (this.cameraMode === "stage") this.stagePitch = clamp(this.stagePitch + this.pitchInput * 1.4 * dt, -0.75, 0.55);
      else this.pitch = clamp(this.pitch + this.pitchInput * 1.4 * dt, -0.85, 0.92);
    }
    const kougai = this.playMode === "kougai";
    const rolling = !kougai && this.isRolling;
    this.rollAngle = rolling ? Math.sin(t * 9) * 0.08 : 0;
    if (!kougai && this.tobipo === "crouch") {
      this.tobipoCrouchTimer += dt;
      if (this.tobipoCrouchTimer >= 0.5) {
        this.tobipo = "airborne";
        this.vy = 11.42;
        this.jumpHoldActive = false;
        this.sfx("jump");
        this.push();
      }
    }
    if (!kougai && this.tobipo === "superLaunch") {
      this.vy = damp(this.vy, 2.35, 4.5, dt);
      this.y += this.vy * dt;
      if (this.y >= this.impaleY) {
        this.y = this.impaleY;
        this.vy = 0;
        this.tobipo = "impaled";
        this.impaledTimer = 0;
        this.sfx("land");
        this.push();
      }
    } else if (!kougai && this.tobipo === "impaled") {
      const before = this.impaledTimer;
      this.impaledTimer += dt;
      this.y = this.impaleY;
      this.vy = 0;
      if (before < 2 && this.impaledTimer >= 2) this.push();
    } else if (this.y > 0 || this.vy > 0) {
      const normal = this.tobipo === "idle";
      const holdFor = normal ? 0.147 : 0.22;
      const holdAcc = normal ? 2.25 : 1;
      const gravity = normal ? 72 : 32;
      if (this.jumpHoldActive && this.jumpHoldElapsed < holdFor && this.vy > 0) {
        this.jumpHoldElapsed += dt;
        this.vy += holdAcc * dt;
      } else this.vy -= gravity * dt;
      this.y += this.vy * dt;
      if (this.y <= 0) {
        this.y = 0;
        if (this.vy < -3) this.sfx("land");
        this.vy = 0;
        this.jumpHoldActive = false;
        if (this.tobipo === "airborne") {
          this.tobipo = "idle";
          this.push();
        }
      }
    }
    const hold = !kougai && this.uoMode === "hold";
    const spin = !kougai && this.uoMode === "spin";
    this.kougai = damp(this.kougai, kougai ? 1 : 0, 10, dt);
    this.uo = damp(this.uo, spin ? 1 : hold ? 0.85 : 0, 12, dt);
    this.leftHandBlend = damp(this.leftHandBlend, this.leftHandActive ? 1 : 0, 18, dt);
    this.leftHandUpSmooth = damp(this.leftHandUpSmooth, this.leftHandUpTarget, 16, dt);
    this.rightHandBlend = damp(this.rightHandBlend, this.rightHandActive ? 1 : 0, 18, dt);
    this.rightHandUpSmooth = damp(this.rightHandUpSmooth, this.rightHandUpTarget, 16, dt);

    // the beat curve: one peak per beat
    let y2 = (0.5 + 0.5 * Math.cos(this.beatPhase)) ** 2.2;
    if (!kougai && this.activeSubAction === "clap") {
      if (this.clapSingleTimer > 0) {
        this.clapSingleTimer += dt;
        if (this.clapSingleTimer <= 0.12) y2 = Math.sin((this.clapSingleTimer / 0.12) * Math.PI);
        else {
          this.clapSingleTimer = 0;
          this.clapHoldPhase = Math.PI;
          y2 = 0;
          if (!this.clapHoldActive) {
            this.activeSubAction = "none";
            this.push();
          }
        }
      } else {
        this.clapHoldPhase += dt * (this.bpm / 60) * Math.PI * 2;
        y2 = (0.5 + 0.5 * Math.cos(this.clapHoldPhase)) ** 2.2;
      }
    }
    this.targetFor(t, y2, rolling, hold, spin);
    this.blend(dt, rolling);
    this.firstPersonVisibility(dt, rolling, hold, spin);
    this.cameraSmoothing(dt, rolling);
  }

  /** updatePlayer's target pose. */
  private targetFor(t: number, y2: number, rolling: boolean, hold: boolean, spin: boolean) {
    const kougai = this.playMode === "kougai";
    const b2 = Math.sin(t * 25);
    const x2 = t * 32;
    const crouch = !kougai && this.tobipo === "crouch";
    const airborne = !kougai && this.tobipo === "airborne" && this.y > 0.05;
    const launch = !kougai && this.tobipo === "superLaunch";
    const impaled = !kougai && this.tobipo === "impaled";
    const E = crouch ? Math.sin(Math.min(1, this.tobipoCrouchTimer / 0.22) * (Math.PI / 2)) : 0;
    const D = this.targetPose;
    if (rolling) {
      if (impaled) {
        const w = Math.max(0, 1 - this.impaledTimer * 0.65) * Math.sin(t * 22) * 0.25;
        D.bodyYOffset = 0;
        D.bodyRotX = Math.PI / 2 + 0.08;
        D.bodyRotZ = this.rollAngle;
        D.headRotX = 0.16;
        D.headRotZ = 0;
        D.leftLegFlex = 0.35 + w;
        D.leftKneeFlex = -0.55 - w * 0.6;
        D.rightLegFlex = 0.35 - w;
        D.rightKneeFlex = -0.55 + w * 0.6;
      } else {
        D.bodyYOffset = 0.22 + Math.sin(t * 14) * 0.015 + (crouch ? -0.06 * E : 0);
        D.bodyRotX = Math.PI / 2 + Math.sin(t * 12) * 0.04;
        D.bodyRotZ = this.rollAngle;
        D.headRotX = 0.12;
        D.headRotZ = this.activeSubAction === "none" ? Math.sin(t * 11) * 0.08 : 0;
        const hip = crouch ? 0.3 * E : 0;
        const knee = crouch ? -0.55 * E : 0;
        D.leftLegFlex = 0.95 + Math.sin(t * 18) * 0.26 + hip;
        D.leftKneeFlex = -0.75 + Math.cos(t * 18) * 0.42 + knee;
        D.rightLegFlex = 0.95 - Math.sin(t * 18) * 0.26 + hip;
        D.rightKneeFlex = -0.75 - Math.cos(t * 18) * 0.42 + knee;
      }
    } else {
      D.bodyYOffset = D.bodyRotX = D.bodyRotZ = D.headRotX = D.headRotZ = 0;
      D.leftLegFlex = D.leftKneeFlex = D.rightLegFlex = D.rightKneeFlex = 0;
      if (impaled) {
        D.bodyRotX = 0.12;
        D.bodyRotZ = 0.08;
        D.headRotX = 0.25;
        const w = Math.max(0, 1 - this.impaledTimer * 0.65) * Math.sin(t * 22) * 0.25;
        D.leftLegFlex = 0.28 + w;
        D.leftKneeFlex = -0.42 - w * 0.8;
        D.rightLegFlex = 0.28 - w;
        D.rightKneeFlex = -0.42 + w * 0.8;
      } else if (launch) {
        D.leftLegFlex = D.rightLegFlex = 0.3;
        D.leftKneeFlex = D.rightKneeFlex = -0.52;
      } else if (crouch) {
        const lean = -0.32 * E, hip = 1.05 * E, knee = -1 * E;
        D.bodyYOffset = -(0.74 - (0.35 * Math.cos(hip) + 0.39 * Math.cos(knee)));
        D.bodyRotX = lean;
        D.leftLegFlex = D.rightLegFlex = hip - lean;
        D.leftKneeFlex = D.rightKneeFlex = knee - hip;
      } else if (airborne) {
        D.leftLegFlex = D.rightLegFlex = 0.44;
        D.leftKneeFlex = D.rightKneeFlex = -0.82;
      } else if (this.y > 0.05) {
        const k = Math.min(1, this.y * 2.4);
        D.leftLegFlex = D.rightLegFlex = 0.2 * k;
        D.leftKneeFlex = D.rightKneeFlex = -0.38 * k;
      }
    }
    // third-person arms
    if (kougai) {
      D.rShX = 2.52; D.rShZ = -0.16; D.rElX = 0.16; D.rElZ = -0.1;
      D.lShX = 0.06; D.lShZ = 0; D.lElX = 0.14; D.lElZ = 0;
    } else {
      let lsx = 0.54, lsz = 0.06, lex = 1.48, lez = 0.16, rsx = 0.54, rsz = -0.06, rex = 1.48, rez = -0.16;
      if (impaled) {
        lsx = 0.05; lsz = -0.18; lex = 0.08; rsx = 0.05; rsz = 0.18; rex = 0.08;
      } else if (spin) {
        // both penlights trace circles in front (two-bone IK onto a circle, solveCircleIkOut)
        let cx = 0.39, cy = -0.05, rad = 0.16, zl = -0.26, zr = 0.26;
        if (this.activeSubAction === "handsUp") { cx = 0.5; cy = -0.02; rad = 0.145; }
        else if (this.activeSubAction === "highClap") { cx = 0.49; cy = -0.02; rad = 0.14; zl = -0.22 + y2 * 0.22; zr = 0.22 - y2 * 0.22; }
        else if (this.activeSubAction === "clap") { cx = 0.36; cy = -0.06; rad = 0.135; zl = -0.22 + y2 * 0.22; zr = 0.22 - y2 * 0.22; }
        else if (this.activeSubAction === "aiai") { cx = 0.48; cy = -0.04; rad = 0.145; zl = -0.24 + b2 * 0.26; zr = 0.24 + b2 * 0.26; }
        const l = circleIk(x2, cx, cy, rad);
        const r = circleIk(x2 + Math.PI, cx, cy, rad);
        lsx = l.shoulderX; lsz = zl; lex = l.elbowX; rsx = r.shoulderX; rsz = zr; rex = r.elbowX;
      } else if (this.activeSubAction === "clap") {
        const ez = -0.28 + y2 * 0.92, sz = -0.44 + y2 * 0.58;
        lsx = rsx = 0.62 + y2 * 0.44;
        lsz = sz; rsz = -sz;
        lex = rex = 1.12 + y2 * 0.56;
        lez = ez; rez = -ez;
      } else if (this.activeSubAction === "highClap") {
        const ez = -0.42 + y2 * 0.96;
        lsx = rsx = 2.52 + y2 * 0.18;
        lsz = -0.08 + y2 * 0.24; rsz = -lsz;
        lex = rex = 0.18 + y2 * 0.28;
        lez = ez; rez = -ez;
      } else if (this.activeSubAction === "aiai") {
        lsx = rsx = rolling ? 2.25 : 2.64;
        lsz = -0.18 + b2 * 0.34; rsz = 0.18 + b2 * 0.34;
        lex = rex = 0.2;
        lez = 0.35; rez = -0.35;
      } else if (this.activeSubAction === "handsUp") {
        lsx = rsx = 2.92; lsz = -0.06; rsz = 0.06; lex = rex = 0.14;
      } else if (launch) {
        lsx = rsx = 2.95; lsz = -0.08; rsz = 0.08; lex = rex = 0.1;
      } else if (crouch && !rolling) {
        lsx = rsx = -0.38 * E; lex = rex = 0.45 * E;
      } else if (airborne) {
        lsx = rsx = 2.48; lsz = -0.14; rsz = 0.14; lex = rex = 0.26;
      } else if (rolling) {
        lsx = 1.52 - Math.sin(t * 17) * 0.24; lsz = -(0.22 + Math.cos(t * 13) * 0.12); lex = 0.72 - Math.cos(t * 19) * 0.28; lez = 0;
        rsx = 1.52 + Math.sin(t * 17) * 0.24; rsz = 0.22 + Math.cos(t * 13) * 0.12; rex = 0.72 + Math.cos(t * 19) * 0.28; rez = 0;
      }
      // the hand pads push an arm forward (2.02) or straight up (2.86) over whatever it's doing
      const lb = impaled ? 0 : this.leftHandBlend;
      const rb = impaled ? 0 : this.rightHandBlend;
      D.lShX = lerp(lsx, lerp(2.02, 2.86, this.leftHandUpSmooth), lb);
      D.lShZ = lerp(lsz, 0, lb);
      D.lElX = lerp(lex, lerp(0.08, 0.2, this.leftHandUpSmooth), lb);
      D.lElZ = lerp(lez, 0, lb);
      D.rShX = lerp(rsx, lerp(2.02, 2.86, this.rightHandUpSmooth), rb);
      D.rShZ = lerp(rsz, 0, rb);
      D.rElX = lerp(rex, lerp(0.08, 0.2, this.rightHandUpSmooth), rb);
      D.rElZ = lerp(rez, 0, rb);
    }
    // first-person arms (camera space)
    if (kougai) {
      D.fpRx = 0.08; D.fpRy = 0.23; D.fpRz = -0.39; D.fpRrx = 0.32; D.fpRrz = -0.06;
      D.fpLx = -0.22; D.fpLy = -0.48; D.fpLz = -0.45; D.fpLrx = -0.25; D.fpLrz = 0.08;
    } else {
      let lx = -0.22, ly = -0.48, lz = -0.45, lrx = -0.25, lrz = 0.08, rx = 0.22, ry = -0.48, rz = -0.45, rrx = -0.25, rrz = -0.08;
      if (spin) {
        const c = Math.cos(x2) * 0.105, s = -Math.sin(x2) * 0.105;
        let up = 0.17, spread = 0.31, sway = 0, tilt = 0.22, lroll = 0, rroll = 0;
        if (this.activeSubAction === "handsUp") { up = 0.25; tilt = 0.34; }
        else if (this.activeSubAction === "highClap") { up = 0.23; tilt = 0.3; spread = 0.34 - y2 * 0.22; lroll = -y2 * 0.28; rroll = y2 * 0.28; }
        else if (this.activeSubAction === "clap") { up = 0.03; tilt = 0.08; spread = 0.34 - y2 * 0.25; lroll = -y2 * 0.32; rroll = y2 * 0.32; }
        else if (this.activeSubAction === "aiai") { up = 0.21; tilt = 0.28; sway = b2 * 0.15; lroll = -b2 * 0.26; rroll = -b2 * 0.26; }
        lx = -spread + sway; ly = up + c; lz = -0.44 + s; lrx = tilt; lrz = lroll;
        rx = spread + sway; ry = up - c; rz = -0.44 - s; rrx = tilt; rrz = rroll;
      } else if (this.activeSubAction === "aiai") {
        const sway = b2 * 0.17, roll = -b2 * 0.32;
        lx = -0.16 + sway; ly = 0.2; lz = -0.4; lrx = 0.32; lrz = roll;
        rx = 0.16 + sway; ry = 0.2; rz = -0.4; rrx = 0.32; rrz = roll;
      } else if (this.activeSubAction === "clap") {
        const w = 0.32 - y2 * 0.285;
        lx = -w; ly = -0.16 + y2 * 0.16; lz = -0.41 - y2 * 0.11; lrx = -0.26 + y2 * 0.38; lrz = -(0.54 - y2 * 0.46);
        rx = w; ry = ly; rz = lz; rrx = lrx; rrz = 0.54 - y2 * 0.46;
      } else if (this.activeSubAction === "highClap") {
        const w = 0.28 - y2 * 0.24;
        lx = -w; ly = 0.19 + y2 * 0.08; lz = -0.39 - y2 * 0.06; lrx = 0.24 + y2 * 0.2; lrz = -(0.54 - y2 * 0.42);
        rx = w; ry = ly; rz = lz; rrx = lrx; rrz = 0.54 - y2 * 0.42;
      } else if (this.activeSubAction === "handsUp") {
        lx = -0.22; ly = 0.23; lz = -0.39; lrx = 0.36; lrz = 0.06;
        rx = 0.22; ry = 0.23; rz = -0.39; rrx = 0.36; rrz = -0.06;
      } else if (this.hasPenlight || hold) {
        rx = 0.24; ry = -0.26; rz = -0.45; rrx = -0.15; rrz = -0.06;
      } else if (rolling) {
        lx = -0.21 + Math.cos(t * 13) * 0.03; ly = -0.08 + Math.sin(t * 17) * 0.06; lz = -0.44; lrx = 0.15 + Math.cos(t * 19) * 0.12; lrz = 0.12;
        rx = 0.21 - Math.cos(t * 13) * 0.03; ry = -0.08 - Math.sin(t * 17) * 0.06; rz = -0.44; rrx = 0.15 - Math.cos(t * 19) * 0.12; rrz = -0.12;
      }
      const lu = this.leftHandUpSmooth, ru = this.rightHandUpSmooth;
      const lb = this.leftHandBlend, rb = this.rightHandBlend;
      D.fpLx = lerp(lx, -0.22, lb);
      D.fpLy = lerp(ly, lerp(-0.01, 0.25, lu), lb);
      D.fpLz = lerp(lz, lerp(-0.58, -0.39, lu), lb);
      D.fpLrx = lerp(lrx, lerp(-0.28, 0.36, lu), lb);
      D.fpLrz = lerp(lrz, 0.06, lb);
      D.fpRx = lerp(rx, 0.22, rb);
      D.fpRy = lerp(ry, lerp(-0.01, 0.25, ru), rb);
      D.fpRz = lerp(rz, lerp(-0.58, -0.39, ru), rb);
      D.fpRrx = lerp(rrx, lerp(-0.28, 0.36, ru), rb);
      D.fpRrz = lerp(rrz, -0.06, rb);
    }
    D.tpLeftPenRotX = spin ? 0 : -2.65;
    D.tpLeftPenRotZ = spin ? -Math.PI / 2 : 0;
    D.tpRightPenRotX = spin ? 0 : -2.65;
    D.tpRightPenRotZ = spin ? Math.PI / 2 : 0;
    D.fpLeftPenRotZ = spin ? -Math.PI / 2 : 0;
    D.fpRightPenRotZ = spin ? Math.PI / 2 : 0;
  }

  /** Blend into the target pose when the action changes (smoothstep over poseBlendDur). */
  private blend(dt: number, rolling: boolean) {
    const key = `${this.playMode}|${this.activeSubAction}|${this.uoMode}|${+rolling}|${this.tobipo}`;
    const D = this.targetPose;
    if (this.lastPoseKey === "") {
      Object.assign(this.pose, D);
      this.poseBlend = 1;
    } else if (key !== this.lastPoseKey) {
      const fromImpaled = this.lastTobipoForPose === "impaled" && this.tobipo === "idle";
      const rollChanged = this.lastRollingForPose !== rolling;
      const singleClap = this.activeSubAction === "clap" && this.clapSingleTimer > 0;
      const clapDone = this.lastSubActionForPose === "clap" && this.activeSubAction === "none";
      if (fromImpaled) {
        Object.assign(this.pose, D);
        this.poseBlend = 1;
      } else {
        Object.assign(this.fromPose, this.pose);
        this.poseBlend = 0;
        this.poseBlendDur = rollChanged ? 0.28 : singleClap ? 0.025 : clapDone ? 0.08 : 0.18;
      }
    }
    this.lastPoseKey = key;
    this.lastTobipoForPose = this.tobipo;
    this.lastRollingForPose = rolling;
    this.lastSubActionForPose = this.activeSubAction;
    if (this.poseBlend < 1) this.poseBlend = Math.min(1, this.poseBlend + dt / this.poseBlendDur);
    const p = this.poseBlend;
    const k = p >= 1 ? 1 : p * p * (3 - 2 * p);
    for (const c of KEYS) this.pose[c] = lerp(this.fromPose[c], D[c], k);
  }

  /** Which first-person arms show: while an action uses them, and for 0.2 s after. */
  private firstPersonVisibility(dt: number, rolling: boolean, hold: boolean, spin: boolean) {
    const v = this.fpVisible;
    if (this.cameraMode !== "first" || (this.playMode === "tadou" && this.tobipo === "impaled")) {
      this.fpLeftVisTimer = this.fpRightVisTimer = 0;
      v.root = v.left = v.right = false;
      return;
    }
    if (this.playMode === "kougai") {
      this.fpLeftVisTimer = 0;
      this.fpRightVisTimer = 0.2;
      v.root = true;
      v.left = false;
      v.right = true;
      return;
    }
    const both = this.activeSubAction !== "none" || spin || rolling;
    const left = both || this.leftHandBlend > 0.04;
    const right = both || this.hasPenlight || hold || this.rightHandBlend > 0.04;
    this.fpLeftVisTimer = left ? 0.2 : Math.max(0, this.fpLeftVisTimer - dt);
    this.fpRightVisTimer = right ? 0.2 : Math.max(0, this.fpRightVisTimer - dt);
    v.left = left || this.fpLeftVisTimer > 0;
    v.right = right || this.fpRightVisTimer > 0;
    v.root = v.left || v.right;
  }

  /** updateCamera's eased values: eye height, fov, roll, and the jump anchors that keep small hops from bobbing the view. */
  private cameraSmoothing(dt: number, rolling: boolean) {
    const tadou = this.playMode === "tadou";
    const crouch = tadou && this.tobipo === "crouch";
    const impaled = tadou && this.tobipo === "impaled";
    const E = crouch ? Math.sin(Math.min(1, this.tobipoCrouchTimer / 0.22) * (Math.PI / 2)) : 0;
    this.eyeHeight = damp(this.eyeHeight, impaled ? 0.92 : rolling ? 0.3 : 1.62 - 0.36 * E, 12, dt);
    const fov = (this.cameraMode === "stage" ? 78 : 72) + Math.min(6, Math.max(0, this.y - 1.3) * 1.8) + this.kougai * 4.5;
    this.fov = damp(this.fov, fov, 10, dt);
    const high = this.tobipo === "superLaunch" || impaled;
    this.firstCamJumpY = damp(this.firstCamJumpY, high ? this.y : this.tobipo === "airborne" ? this.y * 0.88 : this.y * 0.42, high ? 12 : 10, dt);
    this.thirdCamAnchorY = damp(
      this.thirdCamAnchorY, high ? this.y : this.tobipo === "airborne" ? Math.max(0, this.y - 0.65) : this.y * 0.12, high ? 8 : 5, dt,
    );
    this.rollCam = damp(this.rollCam, impaled ? 0.14 : rolling ? Math.sin(this.time * 9) * 0.05 : 0, 12, dt);
  }
}

/** Two-bone IK putting the hand on a circle (upper arm 0.28, forearm 0.295; the site's solveCircleIkOut). */
function circleIk(angle: number, cx: number, cy: number, r: number): { shoulderX: number; elbowX: number } {
  const a = 0.28, b = 0.295;
  const x = cx + r * Math.cos(angle);
  const y = cy - r * Math.sin(angle);
  const d = clamp(Math.hypot(x, y), 0.12, 0.57);
  const base = Math.atan2(-y, -x);
  const inner = Math.acos(clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1));
  const elbow = Math.PI - Math.acos(clamp((a * a + b * b - d * d) / (2 * a * b), -1, 1));
  return { shoulderX: base - inner, elbowX: elbow };
}
