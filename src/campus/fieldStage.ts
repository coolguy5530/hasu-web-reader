import * as THREE from "three";
import type { GLTF, GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { assetUrl } from "../remoteAssets";
import { TextureCapper } from "../live/textureCap";
import { MIRROR } from "./referenceRoom";
import { Ground } from "./ground";
import { STAGE_FLOWERS } from "./referenceLook";
import { REF_TO_WALK } from "./referenceSpace";

/**
 * The Bloom Garden Party field stage's sets (the port plan's item 28b, D8): the Unity walk's `FieldStage`. Not the
 * game's: the game has no outdoor Bloom Garden Party stage and no festival on the campus.
 *
 * Since 2026-12-31 (#948) the stage and the festival are the reference's own (referenceOutdoor.ts with the switch on: its
 * phone pictures, simplified meshes and streaming), and so is the open set (its staircase and windows). Its other two
 * sets, the closed curtain and the opening set's picture, are `never` in the reference's outdoor scene: they come from
 * `live/campus-mirror/bgp/bgp-sets.glb` (scripts/make_campus_bgp.py --sets, from hasu-campus's `Local/bgp.bin` by way
 * of bgp.glb; the beta only, D5), drawn as the Unity walk's `MirrorUnlit` draws them (ported below), without its fog.
 *
 * While the switch is on (season.ts) the stage stands with one of its three sets (the mirror site's sceneStates: the
 * opening set's picture, the closed curtain, the open set), changed at once by E by the stage (`Cycle`). Its one show,
 * Hana Sakeba, stays skipped (the user, 2026-12-30), so `Show`, `EndShow`, `InAudience` and `FloorUnder` aren't ported.
 */

export type FieldSet = "Opening" | "Closed" | "Open";
const SETS: readonly FieldSet[] = ["Opening", "Closed", "Open"];
/** BloomGardenPartyMirror.Group, as the file numbers them: the two sets it holds. */
const enum Group { Opening = 1, Closed = 2 }
/** BloomGardenPartyMirror.Shading: what the two sets use. */
const enum Shading { Colour, Texture }

interface PieceExtras {
  name: string;
  group: Group;
  shading: Shading;
  texture: number;
  collides: boolean;
  cut: number;
}

/**
 * FieldStage's frame in the walk's space (the Unity walk's, x mirrored, and moved by the reference's shift as the sets'
 * file is): its origin the middle of the proscenium at deck height, +z out over the field the stage faces.
 */
const ORIGIN = new THREE.Vector3(-188.729, -14.58, 29.464 + REF_TO_WALK.z);
const FORWARD = new THREE.Vector3(0.968, 0, -0.252).normalize();
/** The deck above the field (m). */
const DECK_HEIGHT = 2.045;
/** The thrust in front of the proscenium: its middle on the stage's axis, half its width and depth (m); E's reach from its edge. */
const THRUST_Z = 3.65, THRUST_HALF_WIDTH = 10.75, THRUST_HALF_DEPTH = 8.4, REACH = 3;
/** The opening set's picture on a phone (px): 2400 × 1430 is 18 MB on the GPU with its mipmaps, 1024 × 610 3.3 MB. */
const PHONE_PICTURE_PX = 1024;
/**
 * Where the stage's coming, going and changing sets reach, so whoever stands there is put on the floor under them: the
 * stage's ground (referenceLook.ts STAGE_FLOWERS) in the walk's space, from under the field to over its trusses.
 */
const STAGE_BOX = new THREE.Box3(
  new THREE.Vector3(STAGE_FLOWERS.minX + REF_TO_WALK.x, -18.6, STAGE_FLOWERS.minZ + REF_TO_WALK.z),
  new THREE.Vector3(STAGE_FLOWERS.maxX + REF_TO_WALK.x, 3.2, STAGE_FLOWERS.maxZ + REF_TO_WALK.z),
);
/** Whether a point (the walk's space) stands where the field stage comes, goes or changes its set. */
export const onFieldStageBox = (at: THREE.Vector3) => STAGE_BOX.containsPoint(at);

const URL = `${MIRROR}/bgp/bgp-sets.glb`;

// ---- the Unity walk's shader (Assets/Campus/Shaders/MirrorUnlit), in GLSL --------------------------------------------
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
void main() {
  vColor = color;
#ifdef PICTURE_UV
  vUv = uv;
#endif
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
}`;

/** MirrorUnlit: the vertex colour as it is (the curtain), or a picture lit by it (the opening set's). */
const UNLIT_FRAG = /* glsl */ `
uniform sampler2D uMap;
uniform float uCutoff;
in vec4 vColor;
in vec2 vUv;
out vec4 outColor;
${TONE}
void main() {
  vec3 c = vColor.rgb;
#ifdef PICTURE_UV
  vec4 t = texture(uMap, vUv);
  if (uCutoff > 0.0 && t.a < uCutoff) discard;
  c = tone(pow(t.rgb, vec3(2.2)) * vColor.rgb * 2.0);
#endif
  outColor = vec4(c, 1.0);
}`;

export class FieldStage {
  /** The two sets where they stand, in the walk's space. */
  readonly group = new THREE.Group();
  private pieces: { extras: PieceExtras; mesh: THREE.Mesh }[] = [];
  private materials: THREE.ShaderMaterial[] = [];
  private textures: THREE.Texture[] = [];
  private _current: FieldSet;
  private grounds: Partial<Record<FieldSet, Ground>> = {};
  private frame = new THREE.Matrix4();

  private constructor(initial: FieldSet) {
    this.group.name = "Bloom Garden Party sets";
    this._current = initial;
    // the stage's frame: z along FORWARD, y up (only its distances are read: InReach)
    const x = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), FORWARD).normalize();
    this.frame.makeBasis(x, new THREE.Vector3(0, 1, 0), FORWARD).setPosition(ORIGIN).invert();
  }

  /**
   * The closed curtain and the opening set's picture, loaded with `initial` up; its programs not compiled yet. `phone`:
   * the picture shrunk to PHONE_PICTURE_PX.
   */
  static async load(loader: GLTFLoader, renderer: THREE.WebGLRenderer, initial: FieldSet, phone: boolean, signal: AbortSignal): Promise<FieldStage> {
    const gltf: GLTF = await loader.loadAsync(assetUrl(URL));
    if (signal.aborted) throw new DOMException("aborted", "AbortError");
    const stage = new FieldStage(initial);
    try {
      await stage.build(gltf, phone ? renderer : null);
    } catch (e) {
      stage.dispose();
      throw e;
    }
    return stage;
  }

  private async build(gltf: GLTF, capOn: THREE.WebGLRenderer | null) {
    const capper = capOn && new TextureCapper(capOn);
    try {
      for (const node of [...gltf.scene.children]) {
        const mesh = node as THREE.Mesh;
        const extras = node.userData as PieceExtras;
        if (!mesh.isMesh || (extras.group !== Group.Opening && extras.group !== Group.Closed)) continue;
        let map: THREE.Texture | null = null;
        if (extras.shading === Shading.Texture && extras.texture >= 0) {
          map = (await gltf.parser.getDependency("texture", extras.texture)) as THREE.Texture;
          // (Clamp, as BloomGardenPartyMirror's; the Unity walk draws in gamma space: sampled as stored)
          map.colorSpace = THREE.NoColorSpace;
          map.anisotropy = 8;
          capper?.cap(map, PHONE_PICTURE_PX);
          this.textures.push(map);
        }
        const mat = new THREE.ShaderMaterial({
          glslVersion: THREE.GLSL3, vertexShader: UNLIT_VERT, fragmentShader: UNLIT_FRAG, side: THREE.DoubleSide,
          defines: map ? { PICTURE_UV: 1 } : {}, uniforms: { uMap: { value: map }, uCutoff: { value: extras.cut } },
        });
        mat.name = `field stage ${extras.name}`;
        this.materials.push(mat);
        mesh.material = mat;
        this.group.add(mesh);
        this.pieces.push({ extras, mesh });
      }
    } finally {
      capper?.dispose();
    }
    if (this.pieces.length !== 2) throw new Error(`bgp-sets.glb has ${this.pieces.length} of its 2 sets`);
    this.group.updateMatrixWorld(true);
    // her floor and walls on each (built while both are up, so each has its own)
    const t0 = performance.now();
    for (const [set, group] of [["Opening", Group.Opening], ["Closed", Group.Closed]] as const) {
      this.grounds[set] = new Ground(this.pieces.filter((p) => p.extras.collides && p.extras.group === group).map((p) => p.mesh), null);
    }
    console.info(`[campus] the field stage's sets, their floor in ${Math.round(performance.now() - t0)} ms`);
    this.put(this._current);
  }

  /** A set's pieces up and the other's down (FieldStage.Put; the open set is the reference's: referenceOutdoor.ts setFieldSet). */
  private put(set: FieldSet) {
    for (const p of this.pieces) p.mesh.visible = (p.extras.group === Group.Opening ? "Opening" : "Closed") === set;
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

  /** Her floor and walls from the set up now, if it's one of these two (the open set's is the reference's). */
  floors(): Ground[] {
    const g = this.grounds[this._current];
    return g ? [g] : [];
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

  dispose() {
    this.group.removeFromParent();
    for (const p of this.pieces) p.mesh.geometry.dispose();
    for (const m of this.materials) m.dispose();
    for (const t of this.textures) {
      (t.image as ImageBitmap | null)?.close?.(); // (GLTFLoader decodes to ImageBitmaps where it can)
      t.dispose();
    }
    for (const g of Object.values(this.grounds)) g.dispose();
    this.grounds = {};
  }
}
