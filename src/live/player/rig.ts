/**
 * The player's otaku, ported from idol-live-house-simulator.ai.studio (docs/live-viewer.md,
 * "Otaku mode", which says where to keep a mirror of the site): its primitive rig, built in code like the
 * original (no model file). Names below are the site's minified ones in its index.pretty.js.
 * - otakuRig (`Od`): a 1.62 m figure of cylinders, capsules, spheres and boxes on Group pivots, front
 *   facing -z (an arm pivot's rotation.x = 0 hangs the arm down, π/2 points it forward), with a penlight
 *   in each hand and the 光害 fan in the right one.
 * - firstPersonArms (`kd`): the two arms the first-person view shows, placed in camera space.
 * - kougaiFan (`wd`): 13 penlights fanned out on a semicircular holder, with a half-disc glow.
 * - blobShadow (`Td`, texture `xd`): a radial-gradient quad under the feet.
 *
 * Materials are the site's MeshStandardMaterial and MeshBasicMaterial with its colours. The penlight
 * blades are emissive above 1, so the venue's bloom (bloom.ts, threshold 1) makes them glow.
 */
import * as THREE from "three";

/** The site's penlight colours (`ne`), in its order. */
export const PENLIGHT_COLORS = [
  { id: "white", label: "白", en: "White", hex: 0xf8fafc },
  { id: "light-pink", label: "薄ピンク", en: "Light pink", hex: 0xf9a8d4 },
  { id: "light-purple", label: "薄紫", en: "Light purple", hex: 0xd8b4fe },
  { id: "light-blue", label: "水色", en: "Light blue", hex: 0x38bdf8 },
  { id: "orange", label: "オレンジ色", en: "Orange", hex: 0xf97316 },
  { id: "green", label: "緑", en: "Green", hex: 0x22c55e },
  { id: "red", label: "赤", en: "Red", hex: 0xef4444 },
  { id: "blue", label: "青", en: "Blue", hex: 0x2563eb },
  { id: "yellow", label: "黄色", en: "Yellow", hex: 0xfacc15 },
] as const;
/** UO (ultra orange): every UO penlight, whatever colour is chosen. */
export const UO_HEX = 0xff8c00;

const SKIN = 0xf4ceb4;
const SHOE = 0x262936;
const PEN_HANDLE = 0xe2e8f0;

let shadowTexture: THREE.Texture | null = null;
/** `xd`: black at 72% in the middle fading out at the rim. */
function blobTexture(): THREE.Texture {
  if (shadowTexture) return shadowTexture;
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const r = g.createRadialGradient(64, 64, 8, 64, 64, 60);
  r.addColorStop(0, "rgba(0, 0, 0, 0.72)");
  r.addColorStop(0.55, "rgba(0, 0, 0, 0.28)");
  r.addColorStop(1, "rgba(0, 0, 0, 0)");
  g.fillStyle = r;
  g.fillRect(0, 0, 128, 128);
  shadowTexture = new THREE.CanvasTexture(c);
  shadowTexture.colorSpace = THREE.SRGBColorSpace;
  return shadowTexture;
}

/** `Td`: a shadow quad of the given radius, just above the floor. */
function blobShadow(radius: number): THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> {
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(radius * 2, radius * 2),
    new THREE.MeshBasicMaterial({ map: blobTexture(), transparent: true, depthWrite: false, opacity: 0.55 }),
  );
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.02;
  return m;
}

const std = (color: number, roughness: number, metalness: number) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
const additive = (color: number, opacity: number) =>
  new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false });

export interface KougaiFan {
  group: THREE.Group;
  glow: THREE.MeshBasicMaterial;
}

/** `wd`: the 光害 fan, its sticks sharing the hand's blade material. */
function kougaiFan(blade: THREE.Material, scale: number, glowHex: number): KougaiFan {
  const g = new THREE.Group();
  const dark = std(0x1e202b, 0.65, 0.25);
  const base = std(0xdbeafe, 0.3, 0.35);
  const collar = std(0xf1f5f9, 0.35, 0.2);
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.019, 0.11, 10), dark);
  handle.position.set(0, 0.025, 0);
  g.add(handle);
  const half = new THREE.Shape();
  half.moveTo(-0.078, 0);
  half.lineTo(0.078, 0);
  half.absarc(0, 0, 0.078, 0, Math.PI, false);
  const plate = new THREE.ExtrudeGeometry(half, { depth: 0.018, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.002, bevelSegments: 2 });
  plate.translate(0, 0.075, -0.009);
  g.add(new THREE.Mesh(plate, base));
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.076, 0.007, 6, 20, Math.PI), dark);
  rim.position.set(0, 0.075, 0);
  g.add(rim);
  const collarGeo = new THREE.CylinderGeometry(0.013, 0.013, 0.042, 8);
  const stickGeo = new THREE.CylinderGeometry(0.0115, 0.0125, 0.22, 8);
  for (let i = 0; i < 13; i++) {
    const a = THREE.MathUtils.lerp(-Math.PI * 0.47, Math.PI * 0.47, i / 12);
    const s = new THREE.Group();
    s.position.set(-Math.sin(a) * 0.074, 0.075 + Math.cos(a) * 0.074, 0);
    s.rotation.z = a;
    const c = new THREE.Mesh(collarGeo, collar);
    c.position.y = 0.018;
    const stick = new THREE.Mesh(stickGeo, blade);
    stick.position.y = 0.145;
    s.add(c, stick);
    g.add(s);
  }
  const glow = new THREE.MeshBasicMaterial({
    color: glowHex, transparent: true, opacity: 0.42, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
  });
  const disc = new THREE.Mesh(new THREE.CircleGeometry(0.32, 24, 0, Math.PI), glow);
  disc.position.set(0, 0.075, 0);
  g.add(disc);
  g.scale.setScalar(scale);
  return { group: g, glow };
}

export interface OtakuRig {
  root: THREE.Group;
  body: THREE.Group;
  head: THREE.Group;
  leftArm: THREE.Group;
  leftElbow: THREE.Group;
  rightArm: THREE.Group;
  rightElbow: THREE.Group;
  leftLeg: THREE.Group;
  leftKnee: THREE.Group;
  rightLeg: THREE.Group;
  rightKnee: THREE.Group;
  leftPen: THREE.Group;
  rightPen: THREE.Group;
  fan: KougaiFan;
  leftBlade: THREE.MeshStandardMaterial;
  rightBlade: THREE.MeshStandardMaterial;
  leftHalo: THREE.Mesh<THREE.CylinderGeometry, THREE.MeshBasicMaterial>;
  rightHalo: THREE.Mesh<THREE.CylinderGeometry, THREE.MeshBasicMaterial>;
  shadow: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  /** The lit body materials and their own colours (LivePlayer dims them with the song's lighting). */
  lit: { mat: THREE.MeshStandardMaterial; base: THREE.Color }[];
}

/** `Od` with the site's player options: white shirt, grey trousers, dark hair, glasses, no happi. */
export function otakuRig(penHex: number): OtakuRig {
  const root = new THREE.Group();
  const shadow = blobShadow(0.46);
  root.add(shadow);
  const body = new THREE.Group();
  root.add(body);
  const skin = std(SKIN, 0.72, 0.02);
  const shirt = std(0xf1f5f9, 0.82, 0.05);
  const pants = std(0x788192, 0.85, 0.05);
  const shoe = std(SHOE, 0.65, 0.15);
  const hair = std(0x1b1615, 0.75, 0.04);
  const glasses = std(0x111318, 0.3, 0.7);
  const handleMat = std(PEN_HANDLE, 0.4, 0.3);

  const leg = (x: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, 0.74, 0);
    const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.066, 0.055, 0.34, 10), pants);
    thigh.position.y = -0.17;
    const knee = new THREE.Mesh(new THREE.SphereGeometry(0.056, 10, 8), pants);
    knee.position.y = -0.35;
    const kneePivot = new THREE.Group();
    kneePivot.position.set(0, -0.35, 0);
    const shin = new THREE.Mesh(new THREE.CylinderGeometry(0.054, 0.048, 0.32, 10), pants);
    shin.position.y = -0.17;
    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.1, 0.2), shoe);
    foot.position.set(0, -0.34, -0.02);
    kneePivot.add(shin, foot);
    pivot.add(thigh, knee, kneePivot);
    return { pivot, kneePivot };
  };
  const l = leg(-0.082);
  const r = leg(0.082);
  body.add(l.pivot, r.pivot);
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.56, 0.16), shirt);
  torso.position.y = 1.03;
  body.add(torso);
  const head = new THREE.Group();
  head.position.set(0, 1.46, 0);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.155, 14, 12), skin);
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.165, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.58), hair);
  cap.rotation.x = 0.2;
  const specs = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.055, 0.04), glasses);
  specs.position.set(0, 0.01, -0.148);
  head.add(skull, cap, specs);
  body.add(head);

  const arm = (x: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, 1.24, 0);
    const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.043, 0.22, 4, 8), shirt);
    upper.position.set(0, -0.14, 0);
    const elbowBall = new THREE.Mesh(new THREE.SphereGeometry(0.044, 10, 8), shirt);
    elbowBall.position.set(0, -0.28, 0);
    const elbow = new THREE.Group();
    elbow.position.set(0, -0.28, 0);
    const fore = new THREE.Mesh(new THREE.CapsuleGeometry(0.039, 0.22, 4, 8), shirt);
    fore.position.set(0, -0.14, 0);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), skin);
    hand.position.set(0, -0.295, 0);
    const pen = new THREE.Group();
    pen.position.set(0, -0.29, 0);
    pen.rotation.x = -2.65;
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.11, 8), handleMat);
    const blade = new THREE.MeshStandardMaterial({ color: penHex, emissive: penHex, emissiveIntensity: 2.2, roughness: 0.2, metalness: 0.05 });
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.24, 10), blade);
    stick.position.y = 0.17;
    const halo = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.04, 0.28, 10), additive(penHex, 0.25));
    halo.position.y = 0.17;
    pen.add(grip, stick, halo);
    elbow.add(fore, hand, pen);
    pivot.add(upper, elbowBall, elbow);
    return { pivot, elbow, pen, blade, halo };
  };
  const la = arm(-0.188);
  const ra = arm(0.188);
  const fan = kougaiFan(ra.blade, 1.05, penHex);
  fan.group.position.set(0, -0.29, 0);
  fan.group.rotation.x = -2.65;
  fan.group.visible = false;
  ra.elbow.add(fan.group);
  body.add(la.pivot, ra.pivot);

  const lit = [skin, shirt, pants, shoe, hair, glasses, handleMat].map((mat) => ({ mat, base: mat.color.clone() }));
  return {
    root, body, head, shadow, fan, lit,
    leftArm: la.pivot, leftElbow: la.elbow, rightArm: ra.pivot, rightElbow: ra.elbow,
    leftLeg: l.pivot, leftKnee: l.kneePivot, rightLeg: r.pivot, rightKnee: r.kneePivot,
    leftPen: la.pen, rightPen: ra.pen, leftBlade: la.blade, rightBlade: ra.blade, leftHalo: la.halo, rightHalo: ra.halo,
  };
}

export interface FirstPersonArms {
  root: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftPen: THREE.Group;
  rightPen: THREE.Group;
  fan: KougaiFan;
  leftBlade: THREE.MeshStandardMaterial;
  rightBlade: THREE.MeshStandardMaterial;
  leftHalo: THREE.Mesh<THREE.CylinderGeometry, THREE.MeshBasicMaterial>;
  rightHalo: THREE.Mesh<THREE.CylinderGeometry, THREE.MeshBasicMaterial>;
  lit: { mat: THREE.MeshStandardMaterial; base: THREE.Color }[];
}

/** `kd`: sleeve, hand and penlight per side, in camera space (root follows the camera). */
export function firstPersonArms(penHex: number): FirstPersonArms {
  const root = new THREE.Group();
  const sleeve = std(0xf1f5f9, 0.85, 0.05);
  const skin = std(SKIN, 0.7, 0.02);
  const handleMat = std(PEN_HANDLE, 0.35, 0.3);
  const side = (s: -1 | 1) => {
    const pivot = new THREE.Group();
    pivot.position.set(s * 0.25, -0.2, -0.43);
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.045, 0.28, 10), sleeve);
    arm.position.set(0, -0.1, 0.08);
    arm.rotation.x = Math.PI * 0.34;
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.04, 10, 8), skin);
    hand.position.set(0, 0.02, 0);
    const pen = new THREE.Group();
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.019, 0.11, 10), handleMat);
    grip.position.set(0, 0.02, -0.02);
    grip.rotation.x = -0.25;
    const blade = new THREE.MeshStandardMaterial({ color: penHex, emissive: penHex, emissiveIntensity: 2.6, roughness: 0.18, metalness: 0.05 });
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.25, 12), blade);
    stick.position.set(0, 0.19, -0.065);
    stick.rotation.x = -0.25;
    const halo = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.04, 0.3, 12), additive(penHex, 0.22));
    halo.position.copy(stick.position);
    halo.rotation.copy(stick.rotation);
    pen.add(grip, stick, halo);
    pivot.add(arm, hand, pen);
    return { pivot, pen, blade, halo };
  };
  const l = side(-1);
  const r = side(1);
  const fan = kougaiFan(r.blade, 0.92, penHex);
  fan.group.position.set(0, 0.01, -0.03);
  fan.group.rotation.x = -0.24;
  fan.group.visible = false;
  r.pivot.add(fan.group);
  root.add(l.pivot, r.pivot);
  const lit = [sleeve, skin, handleMat].map((mat) => ({ mat, base: mat.color.clone() }));
  return {
    root, fan, lit, leftArm: l.pivot, rightArm: r.pivot, leftPen: l.pen, rightPen: r.pen,
    leftBlade: l.blade, rightBlade: r.blade, leftHalo: l.halo, rightHalo: r.halo,
  };
}

/** Free every geometry and material under root (the shadow texture is shared and kept). */
export function disposeTree(root: THREE.Object3D) {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.geometry.dispose();
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) mat.dispose();
  });
}
