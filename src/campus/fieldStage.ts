import * as THREE from "three";
import type { GLTF, GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { assetUrl } from "../remoteAssets";
import { MIRROR } from "./referenceRoom";
import { Ground } from "./ground";

/**
 * The Bloom Garden Party's field stage on the running track, and the festival on the campus (the port plan's item 28b,
 * D8): the Unity walk's `FieldStage` and `BloomGardenPartyMirror`, from the same file, hasu-campus's `Local/bgp.bin`
 * (its tools/make_bgp.py, from the private backup of the 蓮を散歩 mirror; never committed), here as
 * `live/campus-mirror/bgp/bgp.glb` (scripts/make_campus_bgp.py; the beta only, D5). Not the game's: the game has no
 * outdoor Bloom Garden Party stage and no festival on the campus.
 *
 * While the switch is on (season.ts) the stage stands with one of its three sets (the mirror site's sceneStates: the
 * opening set's picture, the closed curtain, the open set's staircase and windows), changed at once by E by the stage
 * (`Cycle`); the festival's lit hatches and fairy lights show at night, as the mirror shows them. Drawn as the Unity
 * walk's three shaders draw them (`MirrorUnlit`, `MirrorFlower`, `MirrorFairyLight`, ported below), without its fog.
 * Its one show, Hana Sakeba, stays skipped (the user, 2026-12-30), so `Show`, `EndShow`, `InAudience` and `FloorUnder`
 * aren't ported.
 */

export type FieldSet = "Opening" | "Closed" | "Open";
const SETS: readonly FieldSet[] = ["Opening", "Closed", "Open"];
/** BloomGardenPartyMirror.Group, as the file numbers them. */
const enum Group { Stage, Opening, Closed, Open, Festival, Night }
/** BloomGardenPartyMirror.Shading. */
const enum Shading { Colour, Texture, TextureAlpha, Flower, Fairy, Lit }

interface PieceExtras {
  name: string;
  group: Group;
  shading: Shading;
  texture: number;
  collides: boolean;
  cut: number;
  /** its placements (glTF space, column-major), the mesh at each under its node's own transform */
  places?: number[][];
}

/**
 * FieldStage's frame in the walk's space (the Unity walk's, x mirrored): its origin the middle of the proscenium at deck
 * height, +z out over the field the stage faces.
 */
const ORIGIN = new THREE.Vector3(-188.729, -14.58, 29.464);
const FORWARD = new THREE.Vector3(0.968, 0, -0.252).normalize();
/** The deck above the field (m). */
const DECK_HEIGHT = 2.045;
/** The thrust in front of the proscenium: its middle on the stage's axis, half its width and depth (m); E's reach from its edge. */
const THRUST_Z = 3.65, THRUST_HALF_WIDTH = 10.75, THRUST_HALF_DEPTH = 8.4, REACH = 3;

const URL = `${MIRROR}/bgp/bgp.glb`;

// ---- the Unity walk's shaders (Assets/Campus/Shaders), in GLSL ------------------------------------------------------
/** (the mirror viewer's tone(): a shoulder over 0.78, then gamma 2.2) */
const TONE = /* glsl */ `
vec3 tone(vec3 c) {
  c = mix(c, 0.78 + 0.30 * (1.0 - exp(-(c - 0.78) / 0.30)), step(0.78, c));
  return pow(max(c, 0.0), vec3(1.0 / 2.2));
}`;

const UNLIT_VERT = /* glsl */ `
in vec4 color;
out vec4 vColor;
out vec2 vUv;
out vec3 vNormal;
out vec3 vWorld;
void main() {
  mat4 m = modelMatrix;
#ifdef USE_INSTANCING
  m = m * instanceMatrix;
#endif
  vec4 w = m * vec4(position, 1.0);
  vWorld = w.xyz;
  vNormal = normalize(mat3(m) * normal);
  vColor = color;
#ifdef PICTURE_UV
  vUv = uv;
#endif
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

/** MirrorUnlit: the vertex colour as it is (the screen's colour), or a picture lit by it, or a placed prop lit by its normal. */
const UNLIT_FRAG = /* glsl */ `
uniform sampler2D uMap;
uniform float uCutoff;
uniform float uPicture;
uniform float uLit;
in vec4 vColor;
in vec2 vUv;
in vec3 vNormal;
in vec3 vWorld;
out vec4 outColor;
${TONE}
// (the site's light() by day without shadows; its sun in the walk's space: x mirrored from the Unity walk's)
vec3 dayLight(vec3 n) {
  const vec3 sunDir = vec3(-0.561782, 0.724880, 0.398684);
  float d = smoothstep(-0.08, 0.42, dot(n, sunDir));
  vec3 light = mix(vec3(0.25, 0.287, 0.263), vec3(0.325, 0.426, 0.57), n.y * 0.5 + 0.5);
  light += (1.0 - abs(n.y)) * (1.0 - d) * vec3(0.078, 0.093, 0.117);
  return light + vec3(0.86, 0.8, 0.66) * d;
}
void main() {
  vec4 t = vec4(1.0);
#ifdef PICTURE_UV
  t = texture(uMap, vUv);
#endif
  if (uCutoff > 0.0 && t.a < uCutoff) discard;
  vec3 c = vColor.rgb;
  if (uPicture > 0.5) c = tone(pow(t.rgb, vec3(2.2)) * vColor.rgb * 2.0);
  else if (uLit > 0.5) {
    // (the face turned to the eye, as the site's shader turns it)
    vec3 n = normalize(vNormal);
    if (dot(n, vWorld - cameraPosition) > 0.0) n = -n;
    c = tone(pow(vColor.rgb, vec3(2.2)) * dayLight(n));
  }
  outColor = vec4(c, 1.0);
}`;

const FLOWER_VERT = /* glsl */ `
uniform float uTime;
in vec4 color;
in vec4 _lightcell;
out vec3 vTint;
out vec2 vUv;
out vec4 vLightCell;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  // (the site's sway: 8 mm, by where the flower is in the Unity walk's space: x mirrored back)
  w.xyz += 0.008 * sin(uTime * 1.4 - w.x * 2.0 + w.y * 1.7 + w.z * 1.3);
  vTint = pow(color.rgb, vec3(2.2));
  vUv = uv;
  // (_LIGHTCELL: the light halved, then the cell, as bytes: make_campus_bgp.py)
  vLightCell = vec4(_lightcell.rgb / 255.0 * 2.0, _lightcell.w);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

/** MirrorFlower: a cell of the site's atlas (r the petals' shading, g the heart, b the leaves), tinted, lit per flower. */
const FLOWER_FRAG = /* glsl */ `
uniform sampler2D uMap;
uniform float uCutoff;
in vec3 vTint;
in vec2 vUv;
in vec4 vLightCell;
out vec4 outColor;
${TONE}
void main() {
  vec4 t = texture(uMap, vUv);
  if (t.a < uCutoff) discard;
  vec3 tint = vTint;
  float cell = vLightCell.w;
  float leaf = step(0.5, t.b);
  vec3 c = tint * mix(vec3(0.50, 0.42, 0.58), vec3(1.04), smoothstep(0.16, 0.66, t.r));
  c = mix(c, vec3(1.0, 0.98, 0.93), smoothstep(0.72, 1.0, t.r) * 0.42);
  c = mix(c, vec3(0.93, 0.62, 0.10), smoothstep(0.55, 0.95, t.g) * 0.8);
  if (cell < 1.5) {
    // (roses: the outer petals light, the heart deep, the gaps darker in their own colour)
    float petal = smoothstep(0.30, 0.92, t.r), heart = smoothstep(0.22, 0.62, t.g);
    c = tint * mix(vec3(0.50, 0.40, 0.48), vec3(1.10, 1.08, 1.06), petal) * mix(1.0, 0.80, heart);
    c = mix(c, tint * tint * 0.9, heart * 0.35);
    c += tint * 0.16 * smoothstep(0.55, 0.75, t.r) * (1.0 - heart);
  }
  if (cell > 7.5) {
    // (hand-drawn roses: deep gaps, a light edge to the petals, the bud near white)
    vec3 lo = tint * tint * 0.55 + tint * 0.22;
    c = mix(lo, tint * 0.98, smoothstep(0.06, 0.52, t.r));
    c = mix(c, mix(tint, vec3(1.0, 0.97, 0.90), 0.58) * 1.06, smoothstep(0.70, 0.98, t.r));
    c = mix(c, vec3(0.93, 0.95, 0.84) * (0.62 + 0.4 * t.r), smoothstep(0.45, 0.75, t.g));
  }
  vec3 g = mix(vec3(0.030, 0.110, 0.045), mix(vec3(0.105, 0.330, 0.060), vec3(0.400, 0.640, 0.160), smoothstep(0.40, 0.85, t.r)), smoothstep(0.10, 0.46, t.r));
  c = mix(c, g, leaf);
  outColor = vec4(tone(c * vLightCell.rgb), 1.0);
}`;

const FAIRY_VERT = /* glsl */ `
uniform float uTime;
in vec4 _corner;
out vec2 vQ;
out float vTwinkle;
void main() {
  vec4 v = viewMatrix * modelMatrix * vec4(position, 1.0);
  float size = 0.068 + 0.0010 * -v.z;
  v.xy += _corner.xy * size;
  v.z += 0.12;
  vQ = _corner.xy;
  vTwinkle = 0.78 + 0.22 * sin(uTime * (1.2 + _corner.z * 1.7) + _corner.z * 40.0);
  gl_Position = projectionMatrix * v;
}`;

/** MirrorFairyLight: a white core in a teal halo, twinkling, toned light by light and added onto what's behind. */
const FAIRY_FRAG = /* glsl */ `
in vec2 vQ;
in float vTwinkle;
out vec4 outColor;
void main() {
  float r = length(vQ);
  float core = smoothstep(0.30, 0.16, r), halo = pow(max(0.0, 1.0 - r), 2.6);
  vec3 c = (vec3(0.95, 1.15, 1.05) * core * 1.9 + vec3(0.30, 0.78, 0.72) * halo * 0.75) * vTwinkle;
  c = mix(c, 0.78 + 0.30 * (1.0 - exp(-(c - 0.78) / 0.30)), step(0.78, c));
  outColor = vec4(pow(max(c, 0.0), vec3(1.0 / 2.2)), 1.0);
}`;

interface Piece {
  extras: PieceExtras;
  objects: THREE.Mesh[];
}

export class FieldStage {
  /** Its pieces where they stand (the stage's and the festival's), in the walk's space. */
  readonly group = new THREE.Group();
  private pieces: Piece[] = [];
  private materials = new Map<string, THREE.ShaderMaterial>();
  private textures: THREE.Texture[] = [];
  private time = { value: 0 };
  private _current: FieldSet;
  private _night = false;
  private grounds: { stage: Ground; sets: Record<FieldSet, Ground> } | null = null;
  private frame = new THREE.Matrix4();

  private constructor(initial: FieldSet) {
    this.group.name = "Bloom Garden Party";
    this._current = initial;
    // the stage's frame: z along FORWARD, y up (only its distances are read: InReach)
    const x = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), FORWARD).normalize();
    this.frame.makeBasis(x, new THREE.Vector3(0, 1, 0), FORWARD).setPosition(ORIGIN).invert();
  }

  /** The stage and the festival, loaded with `initial` up and the night pieces down; its programs not compiled yet. */
  static async load(loader: GLTFLoader, initial: FieldSet, signal: AbortSignal): Promise<FieldStage> {
    const gltf: GLTF = await loader.loadAsync(assetUrl(URL));
    if (signal.aborted) throw new DOMException("aborted", "AbortError");
    const stage = new FieldStage(initial);
    try {
      await stage.build(gltf);
    } catch (e) {
      stage.dispose();
      throw e;
    }
    return stage;
  }

  private async build(gltf: GLTF) {
    const pictures = new Map<number, Promise<THREE.Texture>>();
    const picture = (i: number) => {
      let p = pictures.get(i);
      if (!p) {
        p = (gltf.parser.getDependency("texture", i) as Promise<THREE.Texture>).then((t) => {
          // (Clamp, as BloomGardenPartyMirror's; the Unity walk draws in gamma space: sampled as stored)
          t.colorSpace = THREE.NoColorSpace;
          t.anisotropy = 8;
          this.textures.push(t);
          return t;
        });
        pictures.set(i, p);
      }
      return p;
    };
    const nodes = [...gltf.scene.children];
    // (the pictures decoded together, before the pieces need them)
    const maps = new Map<number, THREE.Texture>();
    const indices = new Set(nodes.map((n) => (n.userData as PieceExtras).texture).filter((t) => t !== undefined && t >= 0));
    await Promise.all([...indices].map(async (i) => maps.set(i, await picture(i))));
    for (const node of nodes) {
      const mesh = node as THREE.Mesh;
      const extras = node.userData as PieceExtras;
      if (!mesh.isMesh || extras.group === undefined) continue;
      const mat = this.material(extras, maps.get(extras.texture) ?? null);
      const piece: Piece = { extras, objects: [] };
      if (extras.places?.length) {
        // a prop at each of its placements: the place × the node's own transform (its dequantizing translation and scale)
        node.updateMatrix();
        const inst = new THREE.InstancedMesh(mesh.geometry, mat, extras.places.length);
        const m = new THREE.Matrix4();
        extras.places.forEach((p, i) => inst.setMatrixAt(i, m.fromArray(p).multiply(node.matrix)));
        inst.computeBoundingSphere();
        inst.name = extras.name;
        piece.objects.push(inst);
        this.group.add(inst);
      } else {
        mesh.material = mat;
        // (each light grows on the screen with its distance: kept from being culled at the edges)
        if (extras.shading === Shading.Fairy) mesh.frustumCulled = false;
        piece.objects.push(mesh);
        this.group.add(mesh);
      }
      this.pieces.push(piece);
    }
    if (!this.pieces.some((p) => p.extras.name === "live-set")) throw new Error("bgp.glb has no live-set");
    this.group.updateMatrixWorld(true);
    // her floor and walls: the stage's, and each set's (built while all are up, so each has its own)
    const collides = (g: Group) => this.pieces.filter((p) => p.extras.collides && p.extras.group === g).flatMap((p) => p.objects);
    const t0 = performance.now();
    this.grounds = {
      stage: new Ground(collides(Group.Stage), null),
      sets: { Opening: new Ground(collides(Group.Opening), null), Closed: new Ground(collides(Group.Closed), null), Open: new Ground(collides(Group.Open), null) },
    };
    console.info(`[campus] the field stage: ${this.pieces.length} pieces, its floor in ${Math.round(performance.now() - t0)} ms`);
    this.put(this._current);
    for (const p of this.pieces) if (p.extras.group === Group.Night) this.show(p, false);
  }

  /** BloomGardenPartyMirror's MaterialFor: one program per shading, picture and cut. */
  private material(e: PieceExtras, map: THREE.Texture | null): THREE.ShaderMaterial {
    const key = `${e.shading}:${e.texture}:${e.cut}`;
    let mat = this.materials.get(key);
    if (mat) return mat;
    if (e.shading === Shading.Flower) {
      mat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: FLOWER_VERT, fragmentShader: FLOWER_FRAG, side: THREE.DoubleSide, uniforms: { uMap: { value: map }, uCutoff: { value: e.cut }, uTime: this.time } });
    } else if (e.shading === Shading.Fairy) {
      mat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: FAIRY_VERT, fragmentShader: FAIRY_FRAG, side: THREE.DoubleSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime: this.time } });
      mat.userData.additive = true; // (not floor: ground.ts)
    } else {
      const picture = e.shading === Shading.Texture || e.shading === Shading.TextureAlpha;
      mat = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3, vertexShader: UNLIT_VERT, fragmentShader: UNLIT_FRAG, side: THREE.DoubleSide,
        defines: picture ? { PICTURE_UV: 1 } : {},
        uniforms: { uMap: { value: map }, uCutoff: { value: e.cut }, uPicture: { value: e.shading === Shading.Texture ? 1 : 0 }, uLit: { value: e.shading === Shading.Lit ? 1 : 0 } },
      });
    }
    mat.name = `field stage ${key}`;
    this.materials.set(key, mat);
    return mat;
  }

  private show(p: Piece, on: boolean) {
    for (const o of p.objects) o.visible = on;
  }

  /** A set's pieces up and the others' down (FieldStage.Put). */
  private put(set: FieldSet) {
    const of = { [Group.Opening]: "Opening", [Group.Closed]: "Closed", [Group.Open]: "Open" } as Partial<Record<Group, FieldSet>>;
    for (const p of this.pieces) {
      const s = of[p.extras.group];
      if (s) this.show(p, s === set);
    }
  }

  get current(): FieldSet {
    return this._current;
  }

  /** What E does by the stage, as the HUD's button says it. */
  get prompt(): string {
    return this._current === "Opening" ? "Close the curtain" : this._current === "Closed" ? "Open the curtain" : "Restore the opening set";
  }

  /** The next set, at once (the site's: opening, closed, open, and round). */
  cycle() {
    this._current = SETS[(SETS.indexOf(this._current) + 1) % SETS.length];
    this.put(this._current);
  }

  /** The festival's night pieces (the lit hatches, the fairy lights), shown at night. */
  set night(on: boolean) {
    if (on === this._night) return;
    this._night = on;
    for (const p of this.pieces) if (p.extras.group === Group.Night) this.show(p, on);
  }

  /** Her floor and walls from the stage: its own and the set up now's (the walk joins them with the campus's). */
  floors(): Ground[] {
    return this.grounds ? [this.grounds.stage, this.grounds.sets[this._current]] : [];
  }

  /**
   * On the thrust or the field beside it, within reach of its edge, in front of the proscenium, clear of where the next
   * set comes up: the closed curtain reaches 0.15 m out (0.6 m leaves her clear of it), and with the set open E would put
   * the opening set's picture up across the staircase she stands on.
   */
  inReach(at: THREE.Vector3): boolean {
    const local = at.clone().applyMatrix4(this.frame);
    const front = this._current === "Open" ? 1 : 0.6;
    if (local.z < front || local.y < -DECK_HEIGHT - 0.6 || local.y > 1) return false;
    const x = local.x / (THRUST_HALF_WIDTH + REACH), z = (local.z - THRUST_Z) / (THRUST_HALF_DEPTH + REACH);
    return x * x + z * z < 1;
  }

  /**
   * Whether a point stands where the stage's come-and-go reaches (its pieces' box, 2 m round: the stage, its sets and
   * flowers), so whoever stands there is put on the floor under them when it comes, goes or changes its set.
   */
  covers(at: THREE.Vector3): boolean {
    if (!this.stageBox) {
      this.stageBox = new THREE.Box3();
      for (const p of this.pieces) if (p.extras.group <= Group.Open) for (const o of p.objects) this.stageBox.expandByObject(o);
      this.stageBox.expandByScalar(2);
    }
    return this.stageBox.containsPoint(at);
  }
  private stageBox: THREE.Box3 | null = null;

  /** Each frame: the flowers' sway and the lights' twinkle (Unity's _Time.y). */
  update(seconds: number) {
    this.time.value = seconds;
  }

  dispose() {
    this.group.removeFromParent();
    const geos = new Set<THREE.BufferGeometry>();
    for (const p of this.pieces) for (const o of p.objects) geos.add(o.geometry);
    for (const g of geos) g.dispose();
    for (const m of this.materials.values()) m.dispose();
    for (const t of this.textures) {
      (t.image as ImageBitmap | null)?.close?.(); // (GLTFLoader decodes to ImageBitmaps where it can)
      t.dispose();
    }
    if (this.grounds) {
      this.grounds.stage.dispose();
      for (const g of Object.values(this.grounds.sets)) g.dispose();
    }
    this.grounds = null;
  }
}
