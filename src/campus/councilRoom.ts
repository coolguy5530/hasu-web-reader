import * as THREE from "three";
import type { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { setUnityLocalTransform } from "../engine/storyItems";
import { assetUrl, dataUrl } from "../remoteAssets";
import type { CharacterState, PropState, ScenarioData } from "../types/scenario";
import { StoryScene } from "./minigames/storyScene";
import { StoryProps } from "./minigames/storyProps";
import { BACK, DOWN, FORWARD, RIGHT, StageMesh, UP, type UvRect } from "./stageMesh";
import { COUNCIL_H as H, COUNCIL_X as X, COUNCIL_Z as Z, DOOR_WIDTH, DOOR_Z, HALLWAY_DOOR, WALL_DEPTH, WALL_X, dotnetRandom } from "./councilLayout";

/**
 * The student council room (生徒会室; port plan item 28, D8: kept), a port of the Unity walk's `CouncilRoom.cs` and
 * `CouncilInterior.cs` (hasu-campus M4, #33): the game has no such room, so its shell and fittings are composed from
 * story pictures 043, 044 and 053 (043's camera looks northwest; the reverse walls are estimates), and the game's own
 * table, chairs, cookie box and tablet stand as 103-ep12-part7 shows them on 043, fitted to a common floor and
 * tabletop. Sachi seated comes in part 2. Built in Unity's space, as the Unity walk does, under a group mirrored in x
 * into the site's (as our exports are); the game's props go through `setUnityLocalTransform` like the story reader's.
 * Its floor and walls are the Unity walk's colliders (`Solid`), boxes the place's `Ground` is built from.
 */

/** The part and its picture the room is staged from (CouncilRoom.Part, Room, Door). */
const PART = "103-ep12-part7";
const ROOM = "story_bg_image_043", DOOR = "story_bg_image_053";
/** Sachi (story character 1011) and her chair, the script's chair 01. */
const SACHI = 1011, SACHI_CHAIR = "seitokaichair01";
const TABLE = "ppadv078_seitokaitable", CHAIR = "ppadv079_seitokaichair", COOKIES = "ppadv084_cookiebox", TABLET = "ppadv085_tablet";

// (the room's measures, its doors: councilLayout.ts) the plant's pot (CouncilInterior.Pot, Unity's space)
const POT = new THREE.Vector3(-3.02, 0, -1.07);
const WALNUT = 0x65321d, TRIM = 0x411e12, CREAM = 0xffebcb, METAL = 0x2e2221;
/** The cushion's top (where Sachi's seated loop rests), its size across and deep, its thickness (CouncilInterior). */
export const SEAT_TOP = 0.39;
const SEAT_WIDTH = 0.508, SEAT_DEPTH = 0.506, CUSHION = 0.091;
/** The carpet's texture (px a side). */
const CARPET = 768;

/** Unity's space into the site's (x mirrored). */
const toSite = (p: { x: number; y: number; z: number }) => new THREE.Vector3(-p.x, p.y, p.z);

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const add = (...vs: THREE.Vector3[]) => vs.reduce((s, x) => s.add(x), new THREE.Vector3());
const mul = (a: THREE.Vector3, k: number) => a.clone().multiplyScalar(k);
/** A region of a 1940 × 1100 story picture by its pixels, left top to right bottom (CouncilInterior.Crop). */
const crop = (left: number, top: number, right: number, bottom: number): UvRect =>
  ({ x: left / 1940, y: 1 - bottom / 1100, width: (right - left) / 1940, height: (bottom - top) / 1100 });
/** A vector turned `deg` about y, as Unity turns it (left-handed: +x goes to −z at 90°). */
function turnY(p: THREE.Vector3, deg: number): THREE.Vector3 {
  const t = THREE.MathUtils.degToRad(deg), c = Math.cos(t), s = Math.sin(t);
  return v(p.x * c + p.z * s, p.y, -p.x * s + p.z * c);
}

/** A seat's middle on the floor from its chair back's place and turn (CouncilInterior.SeatCentre). */
function seatCentre(backrest: THREE.Vector3, yaw: number): THREE.Vector3 {
  const centre = add(backrest, turnY(mul(RIGHT, 0.256), yaw));
  centre.y = 0;
  return centre;
}

/** The shell as first built (kept between visits). */
let kept: CouncilInterior | null = null;

/** CouncilInterior: the shell and fittings, and the colliders, in Unity's space. */
class CouncilInterior {
  readonly solid = new StageMesh();
  readonly windows = new StageMesh();
  readonly doors = new StageMesh();
  readonly floor = new StageMesh();
  private detail = this.windows;
  readonly boxes: THREE.Box3[] = [];
  private cabinets = new THREE.Box3();
  readonly carpet = new Uint8Array(CARPET * CARPET * 4);
  private seats: THREE.Vector3[] = [];

  solidBox(centre: THREE.Vector3, size: THREE.Vector3) {
    this.boxes.push(new THREE.Box3().setFromCenterAndSize(centre, size));
  }
  private face(origin: THREE.Vector3, width: THREE.Vector3, height: THREE.Vector3, r: UvRect) {
    this.detail.patch(origin, add(origin, width), add(origin, width, height), add(origin, height), r);
  }
  private block(x: number, y: number, z: number, w: number, h: number, d: number, colour: number, top = -1) {
    this.solid.box(v(x, y, z), v(w, h, d), colour, top);
  }

  build(table: THREE.Box3) {
    this.detail = this.windows;
    this.solidBox(mul(DOWN, 0.05), v(2 * X, 0.1, 2 * Z));
    this.solidBox(mul(UP, H), v(2 * X, 0.16, 2 * Z));
    for (const side of [-1, 1]) {
      // (room for the follow camera's last 0.4 m behind her 0.25 m, with the near plane and the door's and curtains' relief)
      this.solidBox(v(side * WALL_X, H / 2, 0), v(WALL_DEPTH, H, 2 * Z));
      this.solidBox(v(0, H / 2, side * (Z - 0.09)), v(2 * X, H, 0.34));
      // six tall panels, with recessed joints
      for (let i = 0; i < 6; i++) this.face(v(-X + (i * 2 * X) / 6, 0, side * Z), mul(RIGHT, (2 * X) / 6), mul(UP, H), crop(1344, 326, 1556, 497));
      for (let i = 1; i < 6; i++) this.block(-X + (i * 2 * X) / 6, H / 2, side * (Z - 0.005), 0.009, H, 0.01, TRIM);
      this.block(0, 0.052, side * (Z - 0.02), 2 * X, 0.104, 0.045, WALNUT);
    }
    this.windowBays();
    this.cabinetsAndAwards();
    this.ceiling();
    this.plant();
    this.detail = this.doors;
    this.slidingDoors();
    this.detail = this.floor;
    this.face(v(-X, 0, -Z), mul(RIGHT, 2 * X), mul(FORWARD, 2 * Z), { x: 0, y: 0, width: 1, height: 1 });
    this.carpetOf(table);
  }

  private windowBays() {
    // the window bays go on round behind the viewpoint: the lace pleated in depth, each green curtain gathered into a
    // narrow tie above the sill
    const start = v(-X, 0, -Z), end = add(start, mul(FORWARD, 2 * Z));
    this.solid.quad(start, end, add(end, mul(UP, 0.9)), add(start, mul(UP, 0.9)), 0xb89b80, 0xf3bd8b);
    this.solid.quad(add(start, mul(UP, 0.9)), add(end, mul(UP, 0.9)), add(end, mul(UP, H)), add(start, mul(UP, H)), 0xf3bd8b, CREAM);
    const first = -3.53, span = 1.6;
    this.block(-3.39, 2.73, -0.33, 0.23, 0.14, 6.82, 0xf3c481);
    this.block(-3.43, 0.86, -0.33, 0.14, 0.05, 6.82, CREAM);
    for (let bay = 0; bay < 4; bay++) {
      const z = first + bay * span, n = 40, lace = crop(297, 315, 580, 806);
      const fold = (i: number) => v(-3.4 + 0.024 * Math.cos((i * Math.PI) / 2), 0, z + (span * i) / n);
      for (let i = 0; i < n; i++) {
        const a = fold(i), b = fold(i + 1);
        this.detail.patch(add(a, mul(UP, 0.86)), add(b, mul(UP, 0.86)), add(b, mul(UP, 2.67)), add(a, mul(UP, 2.67)),
          { x: lace.x + (i * lace.width) / n, y: lace.y, width: lace.width / n, height: lace.height });
      }
    }
    for (let i = 0; i <= 4; i++) for (const side of [-1, 1]) {
      if ((i === 0 && side < 0) || (i === 4 && side > 0)) continue;
      const centre = first + span * i + side * 0.12;
      const hem = (j: number, y: number, w: number) => v(-3.26 + 0.028 * Math.cos((j * Math.PI) / 2), y, centre + (j / 12 - 0.5) * w);
      for (let j = 0; j < 12; j++) {
        const u = 585 + j * 5;
        this.detail.patch(hem(j, 0.85, 0.21), hem(j + 1, 0.85, 0.21), hem(j + 1, 1.52, 0.1), hem(j, 1.52, 0.1), crop(u, 610, u + 5, 807));
        this.detail.patch(hem(j, 1.52, 0.1), hem(j + 1, 1.52, 0.1), hem(j + 1, 2.67, 0.24), hem(j, 2.67, 0.24), crop(u, 312, u + 5, 608));
      }
      this.block(-3.26, 1.52, centre, 0.08, 0.061, 0.12, 0xa4854d);
    }
  }

  private cabinetsAndAwards() {
    const sideboard = v(-1.21, 0.45, 3.52);
    this.cabinets = new THREE.Box3().setFromCenterAndSize(sideboard, v(1.88, 0.9, 0.46));
    this.solidBox(sideboard, v(1.88, 0.9, 0.46));
    for (const x of [-2.75, 0.33]) {
      const centre = v(x, 1.205, 3.525), size = v(1.2, 2.29, 0.45);
      this.solid.box(centre, size, TRIM);
      this.solidBox(centre, size);
      this.cabinets.union(new THREE.Box3().setFromCenterAndSize(centre, size));
      this.block(x, 2.36, 3.51, 1.27, 0.054, 0.48, WALNUT);
      this.block(x, 2.31, 3.51, 1.235, 0.046, 0.46, TRIM);
      for (const s of [-1, 1]) this.block(x + s * 0.55, 0.04, 3.36, 0.075, 0.08, 0.08, TRIM);
      for (let j = 0; j < 3; j++) {
        const a = x - 0.6 + 0.4 * j;
        this.face(v(a, 0.06, 3.293), mul(RIGHT, 0.4), mul(UP, 0.76), crop(1034 + 78 * j, 814 + j * 3, 1112 + 78 * j, 998 + j * 7));
        this.face(v(a, 0.82, 3.296), mul(RIGHT, 0.4), mul(UP, 1.47), crop(1035 + 77 * j, 438 - j * 6, 1112 + 77 * j, 811));
        this.block(a, 1.57, 3.29, 0.018, 1.49, 0.026, WALNUT);
      }
    }
    // books behind glazing, certificates, and the five awards across the low sideboard
    this.block(-1.21, 0.47, 3.525, 1.88, 0.81, 0.45, WALNUT);
    this.block(-1.21, 0.87, 3.51, 1.9, 0.055, 0.49, TRIM, WALNUT);
    for (let i = 0; i < 3; i++) this.face(v(-2.15 + i * 0.627, 0.06, 3.294), mul(RIGHT, 0.622), mul(UP, 0.784), crop(1275, 828, 1414, 1014));
    for (let i = 0; i < 2; i++) {
      const x = -1.8 + 0.69 * i;
      this.block(x + 0.234, 1.8, 3.721, 0.47, 0.34, 0.054, TRIM);
      this.face(v(x, 1.63, 3.692), mul(RIGHT, 0.47), mul(UP, 0.34), i === 0 ? crop(1421, 512, 1530, 592) : crop(1582, 504, 1689, 591));
    }
    // the vase and cup turned round their axes; the plaques lean against their stands
    this.award(-1.95, 0.34, 0.118, crop(1317, 716, 1370, 802), [0.54, 0.93, 1, 0.84, 0.4, 0.7]);
    this.face(v(-1.81, 0.9, 3.368), mul(RIGHT, 0.32), add(mul(UP, 0.36), mul(FORWARD, 0.12)), crop(1375, 711, 1451, 800));
    this.award(-0.54, 0.415, 0.08, crop(1629, 694, 1666, 807), [1, 1, 0.26, 0.16, 0.5, 0.84, 0.94, 0.95]);
    this.block(-1.21, 0.94, 3.49, 0.32, 0.08, 0.16, METAL);
    this.block(-0.83, 0.934, 3.46, 0.2, 0.073, 0.14, TRIM);
    this.plate(-1.21, 1.104, 0.183, crop(1463, 706, 1549, 792));
    this.plate(-0.83, 0.994, 0.083, crop(1557, 764, 1596, 803));
  }

  private plate(x: number, y: number, radius: number, r: UvRect) {
    // (chord strips keep the printed face round up close)
    const cx = r.x + r.width / 2;
    for (let i = 0; i < 24; i++) {
      const a = i / 12 - 1, b = (i + 1) / 12 - 1, half = Math.sqrt(1 - ((a + b) / 2) ** 2);
      this.face(v(x - half * radius, y + a * radius, 3.413), mul(RIGHT, 2 * half * radius), mul(UP, (b - a) * radius),
        { x: cx - (half * r.width) / 2, y: r.y + (i * r.height) / 24, width: half * r.width, height: r.height / 24 });
    }
  }

  private award(x: number, height: number, radius: number, r: UvRect, profile: number[]) {
    const n = profile.length - 1, cx = r.x + r.width / 2;
    const point = (i: number, j: number) => {
      const angle = (i * Math.PI) / 10;
      return add(v(x, 0.9 + (height * j) / n, 3.46), mul(add(mul(RIGHT, Math.sin(angle)), mul(FORWARD, -Math.cos(angle))), radius * profile[j]));
    };
    for (let j = 0; j < n; j++) for (let i = -5; i < 15; i++) {
      const k = (i + 5) % 10;
      this.detail.patch(point(i, j), point(i + 1, j), point(i + 1, j + 1), point(i, j + 1),
        { x: cx + (k - 5) * r.width * 0.072 * profile[j], y: r.y + (j * r.height) / n, width: r.width * 0.072 * profile[j], height: r.height / n });
    }
  }

  private ceiling() {
    const corner = v(-X, H, -Z);
    this.solid.quad(corner, add(corner, mul(RIGHT, 7)), add(corner, mul(RIGHT, 7), mul(FORWARD, 7.5)), add(corner, mul(FORWARD, 7.5)), 0xae9d93, 0x756560);
    for (let j = -4; j <= 4; j++) {
      this.block(0, H - 0.003, j * 0.75, 7, 0.004, 0.005, 0x716461);
      this.block(j * 0.75, H - 0.003, 0, 0.005, 0.004, 7.5, 0x716461);
    }
    // the cassette air conditioner, its louvres, the fluorescent strips, the roll-up screen and the projector
    this.block(-0.68, 2.768, -0.12, 1.43, 0.065, 1.43, 0xc8af9b);
    this.block(-0.68, 2.731, -0.12, 1.37, 0.018, 1.37, 0xe3cdb5);
    for (let i = -9; i <= 9; i++) this.block(-0.68, 2.718, -0.12 + i * 0.042, 0.76, 0.01, 0.023, 0x594841);
    for (const side of [-1, 1]) {
      this.block(-0.68, 2.718, -0.12 + side * 0.549, 0.78, 0.01, 0.04, 0x594841);
      this.block(-0.68 + side * 0.549, 2.718, -0.12, 0.04, 0.01, 0.78, 0x594841);
    }
    for (const x of [-1.08, 1.93]) for (const z of [-1.27, 1.31]) {
      this.block(x, 2.763, z, 2.16, 0.06, 0.16, 0xe4d6cb);
      this.block(x, 2.726, z, 2.13, 0.016, 0.138, 0xfff9df);
    }
    this.block(-0.74, 2.72, 2.22, 2.87, 0.14, 0.18, 0xc5b8ab);
    this.block(-0.74, 2.67, 2.12, 2.75, 0.033, 0.04, 0xfff9df);
    this.block(-0.74, 2.785, -1.95, 0.49, 0.02, 0.34, CREAM);
    this.block(-0.74, 2.7, -1.95, 0.18, 0.14, 0.19, METAL);
    this.block(-0.74, 2.6, -1.95, 0.44, 0.133, 0.33, 0x1e1919);
    this.solid.rod(v(-0.61, 2.55, -1.98), v(-0.61, 2.55, -1.71), 0.078, METAL, 16);
  }

  private plant() {
    const p = POT;
    this.solidBox(add(p, mul(UP, 0.86)), v(0.54, 1.72, 0.54));
    this.solid.rod(p.clone(), add(p, mul(UP, 0.413)), 0.216, 0x253054, 24);
    this.solid.rod(add(p, mul(UP, 0.39)), add(p, mul(UP, 0.42)), 0.234, 0x334674, 24);
    // braided stems; the leaf whorls lit from the window's side
    const centre = add(p, mul(UP, 0.412));
    const rim = (k: number) => add(centre, mul(add(mul(RIGHT, Math.cos((k * Math.PI) / 12)), mul(FORWARD, Math.sin((k * Math.PI) / 12))), 0.22));
    for (let i = 0; i < 24; i++) this.solid.quad(centre.clone(), rim(i), rim(i + 1), centre.clone(), METAL);
    for (let i = 0; i < 2; i++) {
      const stem = (k: number) => add(p, mul(UP, 0.405 + k * 0.043), mul(add(mul(RIGHT, Math.cos(k * 0.64 + Math.PI * i)), mul(FORWARD, Math.sin(k * 0.64 + Math.PI * i))), 0.024));
      for (let k = 0; k < 28; k++) this.solid.rod(stem(k), stem(k + 1), 0.03, 0xb88246);
    }
    const random = dotnetRandom(43);
    const noise = () => random() - 0.5;
    for (let k = 0; k < 940; k++) {
      const t = k / 940;
      const angle = k * 2.4 + noise() * 0.15;
      const radial = v(Math.sin(angle), 0, Math.cos(angle));
      const axis = new THREE.Vector3().crossVectors(UP, radial);
      const crown = add(p, mul(UP, 1.4 + t * 0.63), mul(radial, 0.26 * Math.sqrt(4 * t * (1 - t))));
      const tip = add(crown, mul(radial, 0.14 + 0.12 * noise()), mul(axis, noise() * 0.14), mul(UP, -(0.18 - t * 0.21 + noise() * 0.16)));
      const ridge = add(mul(add(crown, tip), 0.5), mul(UP, 0.043));
      const light = t - 0.12 * radial.x + noise() * 0.32;
      const leaf = light > 0.72 ? 0xd9eb51 : light > 0.4 ? 0xa8bd29 : 0x726214;
      this.solid.quad(crown, add(ridge, mul(axis, 0.04)), tip, add(ridge, mul(axis, -0.04)), leaf, 0x484410);
    }
  }

  private slidingDoors() {
    const z = DOOR_Z, leaf = DOOR_WIDTH / 2;
    const base = v(X, 0, Z);
    this.solid.quad(base, add(base, mul(BACK, 2 * Z)), add(base, mul(BACK, 2 * Z), mul(UP, H)), add(base, mul(UP, H)), 0xb28e70, CREAM);
    this.block(3.47, 0.403, 0, 0.058, 0.806, 7.5, 0xb88765);
    this.block(3.46, 0.82, 0, 0.08, 0.044, 7.5, CREAM);
    this.block(3.429, 1.103, z, 0.06, 2.206, 2.04, TRIM);
    for (let i = 0; i < 2; i++) {
      const edge = z + leaf * (1 - i), x = 3.39 - i * 0.022;
      // (053 cuts off below the handles: the recessed wood panels carried down to the track)
      const a = v(x, 0, edge), l = i === 0 ? 374 : 936, r = i === 0 ? 932 : 1552;
      this.face(a, mul(BACK, leaf - 0.003), mul(UP, 0.54), crop(l, 839, r, 1082));
      this.face(add(a, mul(UP, 0.54)), mul(BACK, leaf - 0.003), mul(UP, 1.61), crop(l, 95, r, 1087));
      this.block(3.405, 1.096, z + (i === 0 ? 1 : -1), 0.088, 2.192, 0.08, CREAM);
    }
    this.block(3.398, 2.18, z, 0.104, 0.08, 2.09, CREAM);
    this.block(3.39, 0.025, z, 0.085, 0.05, 1.96, WALNUT);
    this.block(3.465, 1.89, z - 1.177, 0.055, 0.413, 0.16, WALNUT);
    this.face(v(3.433, 1.687, z - 1.1), mul(BACK, 0.152), mul(UP, 0.408), crop(1602, 122, 1688, 356));
  }

  /** A chair's seat from its back's place and turn (CouncilInterior.Seat). */
  seat(backrest: THREE.Vector3, yaw: number) {
    const centre = seatCentre(backrest, yaw);
    this.seats.push(centre);
    this.solidBox(add(centre, mul(UP, 0.47)), v(0.57, 0.94, 0.57));
    this.solid.box(add(centre, mul(UP, SEAT_TOP - CUSHION / 2)), v(SEAT_WIDTH, CUSHION, SEAT_DEPTH), 0x72351d, 0xc67d46);
    this.solid.rod(add(centre, mul(UP, 0.085)), add(centre, mul(UP, SEAT_TOP - CUSHION)), 0.042, METAL, 12);
    for (let j = 0; j < 5; j++) {
      const wheel = add(centre, turnY(mul(RIGHT, 0.217), 72 * j));
      this.solid.rod(add(centre, mul(UP, 0.114)), add(wheel, mul(UP, 0.064)), 0.017, METAL);
      this.solid.rod(add(wheel, mul(UP, 0.034)), add(wheel, mul(UP, 0.034), mul(FORWARD, 0.031)), 0.034, METAL, 12);
    }
  }

  private carpetOf(table: THREE.Box3) {
    // a fine herringbone and soft contact shadows, in the room's terms (no baked lightmap in the dump)
    const centre = table.getCenter(new THREE.Vector3()), half = table.getSize(new THREE.Vector3()).multiplyScalar(0.5);
    const shelf = this.cabinets.min, rightEdge = this.cabinets.max.x;
    const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
    for (let j = 0; j < CARPET; j++) for (let i = 0; i < CARPET; i++) {
      const x = X * ((2 * i) / CARPET - 1), z = Z * ((2 * j) / CARPET - 1);
      const edge = Math.max(Math.abs(x - centre.x) - half.x, Math.abs(z - centre.z) - half.z);
      let light = 1 - (0.13 * x) / X - 0.15 * (Math.abs(z) / Z) ** 4;
      light -= 0.33 * clamp01(1 - Math.abs(edge + 0.34) / 1.05);
      for (const p of this.seats) light -= 0.26 * clamp01(1 - ((x - p.x) ** 2 + (z - p.z) ** 2) * 2);
      const cabinetDistance = Math.max(shelf.z - z, Math.max(shelf.x - x, x - rightEdge));
      light -= 0.17 * clamp01(1 - cabinetDistance * 3);
      light -= 0.45 * clamp01(1 - ((x - POT.x) ** 2 + (z - POT.z) ** 2) * 3);
      const thread = (i + ((((i / 16) | 0) & 1) === 0 ? j : -j)) & 3;
      light += 0.024 * (thread - 1.5);
      const k = (j * CARPET + i) * 4;
      this.carpet[k] = Math.round(clamp01(0.83 * light) * 255);
      this.carpet[k + 1] = Math.round(clamp01(0.735 * light) * 255);
      this.carpet[k + 2] = Math.round(clamp01(0.595 * light) * 255);
      this.carpet[k + 3] = 255;
    }
  }
}

/**
 * Sachi at the council table (CouncilRoom.SeatSachi, the Unity walk's #58): her costume and seated loop as 103-ep12-part7
 * has her on 043 (story character 1011 in costume character 9007's uniform, `mot_00_20911`, 着座通常待機), and her seat:
 * chair 01's (the script's, hers), in the site's space, facing the table (the chair's +x, Unity's yaw + 90°).
 */
export interface CouncilSeat {
  costume: string;
  motion: string;
  at: THREE.Vector3;
  yaw: number;
}

/** The council room as loaded: its group (in the site's space), the boxes its floor is built from, and what to free. */
export interface CouncilRoom {
  group: THREE.Group;
  /** Sachi's costume, loop and seat, or null where the part has none for her. */
  sachi: CouncilSeat | null;
  /** Unity's colliders as meshes, never drawn (the place's `Ground`). */
  solids: THREE.Group;
  dispose: () => void;
}

/** A prop's world bounds in Unity's space, its meshes shown (as Unity's MeshRenderers, which skip inactive ones). */
function unityBounds(obj: THREE.Object3D, only?: (m: THREE.Mesh) => boolean): THREE.Box3 {
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3(), part = new THREE.Box3();
  const shown = (o: THREE.Object3D | null): boolean => !o || (o.visible && shown(o.parent));
  obj.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !shown(m) || (only && !only(m))) return;
    m.geometry.computeBoundingBox();
    box.union(part.copy(m.geometry.boundingBox!).applyMatrix4(m.matrixWorld));
  });
  return new THREE.Box3(v(-box.max.x, box.min.y, box.min.z), v(-box.min.x, box.max.y, box.max.z));
}

/**
 * The council room: its props from 103-ep12-part7 as they stand on 043 (CouncilRoom.ReadLayout: the first turn on that
 * background), fitted as the Unity walk fits them (CouncilRoom.Furnish), the shell built round them, the pictures put
 * on. Null if the part or a prop didn't load.
 */
export async function loadCouncilRoom(loader: GLTFLoader): Promise<CouncilRoom | null> {
  let data: ScenarioData;
  try {
    const res = await fetch(dataUrl(`scenarios/${PART}.json`));
    if (!res.ok) throw new Error(`${res.status}`);
    data = (await res.json()) as ScenarioData;
  } catch (e) {
    console.warn(`[campus] council room: no scenario ${PART}:`, e);
    return null;
  }
  const scene = new StoryScene(data);
  let turn = 0;
  while (turn < scene.turnCount && scene.backgroundAt(turn, 0)?.bgId !== ROOM) turn++;
  if (turn >= scene.turnCount) return null;
  const props = scene.props(turn, 0);
  const find = (id: string) => props.find((p) => p.id === id);
  const table = find(TABLE), cookies = find(COOKIES), tablet = find(TABLET);
  const chairs = props.filter((p) => p.id === CHAIR);
  if (!table || !cookies || !tablet || !chairs.length) return null;
  // (CouncilRoom.ReadLayout: her first line on 043, its state before it, still the seated idle; story character 1011)
  const line = data.turns.find((t) => t.characterId === SACHI && t.stateBefore?.background?.bgId === ROOM);
  const her: CharacterState | null = Object.values(line?.stateBefore?.characters ?? {}).find((c) => c.characterId === SACHI) ?? null;
  let sachi: CouncilSeat | null = null;

  const store = new StoryProps(loader);
  const group = new THREE.Group();
  group.name = "生徒会室";
  const propsGroup = new THREE.Group();
  group.add(propsGroup);
  // the table's two occupied sides turned to the cabinets (+z) and the windows (−x): every prop turned by this about y
  const turn0 = 90 - table.rotation[1];
  const offset = (p: PropState, origin: PropState) =>
    turnY(v(p.position[0] - origin.position[0], p.position[1] - origin.position[1], p.position[2] - origin.position[2]), turn0);
  const yawOf = (p: PropState) => turn0 + p.rotation[1];
  const place = async (p: PropState, at: THREE.Vector3, scale = p.scale) => {
    const item = await store.copy(p);
    if (!item) throw new Error(`story prop ${p.id} didn't load`);
    item.name = p.alias;
    setUnityLocalTransform(item, [at.x, at.y, at.z], [p.rotation[0], yawOf(p), p.rotation[2]], scale);
    propsGroup.add(item);
    return item;
  };

  // (the shell built once and kept, as the Unity walk keeps its CouncilInterior: only its data, between visits)
  const fresh = !kept;
  const shell = kept ?? new CouncilInterior();
  try {
    // at the close-up's scale the tabletop is 1.16 m high: the whole 078 fitted to 044's seated table, its legs on the carpet
    const desk = await place(table, v(0, 0, 0));
    const original = unityBounds(desk);
    const fit = 0.73 / (original.max.y - original.min.y);
    const scaled: [number, number, number] = [table.scale[0] * fit, table.scale[1] * fit, table.scale[2] * fit];
    setUnityLocalTransform(desk, [0, -original.min.y * fit, 0], [table.rotation[0], yawOf(table), table.rotation[2]], scaled);
    const bounds = unityBounds(desk);
    desk.traverse((o) => {
      if (!(o as THREE.Mesh).isMesh || !o.name.startsWith("table")) return;
      const b = unityBounds(o);
      const c = b.getCenter(new THREE.Vector3()), s = b.getSize(new THREE.Vector3());
      if (fresh) shell.solidBox(v(c.x, b.max.y / 2, c.z), v(s.x, b.max.y, s.z));
    });
    // the tabletop pair kept together (their authored separation and turn)
    const corner = mul(offset(cookies, table), fit);
    corner.z -= 0.04; // (the tablet's folding stand clear of the edge once the table's fitted)
    corner.y = bounds.max.y;
    await place(cookies, corner);
    const separation = offset(tablet, cookies);
    separation.y = 0;
    await place(tablet, add(corner, separation));
    // the backs ordered by their story offsets along the window's side, full-size seats at least 0.60 m apart on the
    // fitted edge (079 shows only its back, semotare)
    const seat = async (p: PropState, x: number, z: number) => {
      await place(p, v(x, 0.36, z));
      if (fresh) shell.seat(v(x, 0.36, z), yawOf(p));
      // (chair 01 is Sachi's, the script says: her seat's middle, facing the table, the chair's +x)
      if (p.alias === SACHI_CHAIR && her?.costumeId && her.motionId) {
        sachi = { costume: her.costumeId, motion: her.motionId, at: toSite(seatCentre(v(x, 0.36, z), yawOf(p))), yaw: -THREE.MathUtils.degToRad(yawOf(p) + 90) };
      }
    };
    const sorted = [...chairs].sort((a, b) => offset(a, table).z - offset(b, table).z);
    const atEnd = (p: PropState) => -Math.sin(THREE.MathUtils.degToRad(yawOf(p))) < -0.5;
    const row = sorted.filter((p) => !atEnd(p));
    const middle = row[Math.floor(row.length / 2)];
    const centre = bounds.getCenter(new THREE.Vector3());
    for (let i = 0; i < row.length; i++) {
      const o = offset(row[i], middle).z * fit, gap = 0.6 * (i - Math.floor(row.length / 2));
      await seat(row[i], bounds.min.x - 0.51, centre.z + (Math.abs(o) < Math.abs(gap) ? gap : o));
    }
    const end = sorted.find(atEnd);
    if (end) {
      const x = THREE.MathUtils.clamp(bounds.min.x + offset(end, middle).x * fit, bounds.min.x + 0.34, bounds.max.x - 0.34);
      await seat(end, x, bounds.max.z + 0.51);
    }
    if (her && !sachi) console.warn(`[campus] council room: no ${SACHI_CHAIR} for Sachi`);
    if (fresh) shell.build(bounds);
    kept = shell;
  } catch (e) {
    console.warn("[campus] council room:", e);
    void store.dispose();
    return null;
  }

  // CouncilInterior.Install: the shell's faces unlit and drawn from both sides, as the Unity walk's URP Unlit with no culling
  const pictures = new THREE.TextureLoader();
  const picture = (id: string) => {
    const t = pictures.load(assetUrl(`/assets/story/backgrounds/${id}.webp`));
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const textures: THREE.Texture[] = [picture(ROOM), picture(DOOR), shell.solid.palette()];
  const carpet = new THREE.DataTexture(shell.carpet, CARPET, CARPET, THREE.RGBAFormat);
  carpet.colorSpace = THREE.SRGBColorSpace;
  carpet.generateMipmaps = true;
  carpet.minFilter = THREE.LinearMipmapLinearFilter;
  carpet.magFilter = THREE.LinearFilter;
  carpet.needsUpdate = true;
  textures.push(carpet);
  const mirrored = new THREE.Group();
  mirrored.scale.x = -1; // (Unity's space into the site's)
  group.add(mirrored);
  const geometries: THREE.BufferGeometry[] = [], materials: THREE.Material[] = [];
  const surface = (name: string, mesh: StageMesh, map: THREE.Texture) => {
    const geometry = mesh.toGeometry(), material = new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide });
    const m = new THREE.Mesh(geometry, material);
    m.name = name;
    mirrored.add(m);
    geometries.push(geometry);
    materials.push(material);
  };
  surface("Windows and display cases", shell.windows, textures[0]);
  surface("Council doors", shell.doors, textures[1]);
  surface("Panelling and fittings", shell.solid, textures[2]);
  surface("Carpet", shell.floor, carpet);

  // the colliders, for the floor and the walls (a mirrored group too, never drawn)
  const solids = new THREE.Group();
  solids.scale.x = -1;
  const boxGeometry = new THREE.BoxGeometry(1, 1, 1), boxMaterial = new THREE.MeshBasicMaterial();
  for (const b of shell.boxes) {
    const m = new THREE.Mesh(boxGeometry, boxMaterial);
    b.getCenter(m.position);
    b.getSize(m.scale);
    solids.add(m);
  }
  return {
    group,
    sachi,
    solids,
    dispose: () => {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      for (const t of textures) t.dispose();
      boxGeometry.dispose();
      boxMaterial.dispose();
      void store.dispose();
    },
  };
}

/**
 * The 生徒会室 plaque beside the council room's door in the 2F hallway (`CampusHallway.SchoolDoors`: a 0.16 × 0.435 m card
 * cut from picture 053, councilLayout.ts HALLWAY_DOOR.plaque), facing into the hallway; freed with the room it's added to.
 */
export function councilPlaque(): THREE.Mesh {
  const map = new THREE.TextureLoader().load(assetUrl(`/assets/story/backgrounds/${DOOR}.webp`));
  map.colorSpace = THREE.SRGBColorSpace;
  map.offset.set(1602 / 1940, 744 / 1100);
  map.repeat.set(86 / 1940, 234 / 1100);
  const plaque = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.435), new THREE.MeshBasicMaterial({ map }));
  plaque.name = "生徒会室";
  plaque.position.copy(toSite(HALLWAY_DOOR.plaque));
  plaque.rotation.y = Math.PI; // (facing −z, into the hallway)
  return plaque;
}
