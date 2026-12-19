import * as THREE from "three";
import { assetUrl } from "../../remoteAssets";
import type { Pose, SceneJson, SceneNode } from "./timeline";

/**
 * The GetCardAnimation scene (gacha/anim/scene.json) in three.js: each GameObject an Object3D, each SpriteRenderer a
 * textured quad, drawn in Unity's sprite order (sorting layer, order in layer, then distance), seen by the scene's
 * perspective camera (vertical fov 60° at z −15). Unity is left-handed with the camera looking down +z; three is
 * right-handed looking down −z, so z and the x / y rotations flip sign (Unity's euler order ZXY is three's "YXZ").
 * Sprites the game's code sets at run time (the pack art, the card faces, the UR backgrounds) go in by setSprite.
 */

const ANIM = "/assets/gacha/anim";
const loader = new THREE.TextureLoader();
loader.setCrossOrigin("anonymous");
const textures = new Map<string, Promise<THREE.Texture>>();

function texture(url: string): Promise<THREE.Texture> {
  let p = textures.get(url);
  if (!p) {
    p = loader.loadAsync(assetUrl(url)).then((t) => {
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 4;
      return t;
    });
    textures.set(url, p);
  }
  return p;
}

interface SpriteSlot {
  node: SceneNode;
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  /** the sprite's world size and pivot when drawn simple: [w, h, pivotX, pivotY] in units */
  geom: [number, number, number, number] | null;
  baseColor: THREE.Color;
  baseAlpha: number;
}

export interface RuntimeSprite {
  url: string;
  w: number;
  h: number;
  pivot?: [number, number];
  ppu?: number;
}

export class GachaScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly objects = new Map<number, THREE.Object3D>();
  private sprites = new Map<number, SpriteSlot>();
  private byPath = new Map<string, number>();

  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly data: SceneJson,
    /** the subtrees to build (by path prefix): the pack or card player's */
    roots: string[],
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, premultipliedAlpha: false });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    const cam = data.camera as SceneJson["camera"] & { fov?: number };
    this.camera = new THREE.PerspectiveCamera(cam.fov ?? 60, 1080 / 1920, cam.near ?? 0.3, cam.far ?? 1000);
    this.camera.position.set(cam.pos[0], cam.pos[1], -cam.pos[2]);
    this.camera.lookAt(cam.pos[0], cam.pos[1], 0);
    for (const n of data.nodes) this.byPath.set(n.path, n.id);
    const keep = (n: SceneNode) => roots.some((r) => n.path === r || n.path.startsWith(`${r}/`));
    // the kept subtrees' ancestors (AnimationRoot) go in too, for their transforms
    const above = (n: SceneNode) => roots.some((r) => r.startsWith(`${n.path}/`));
    for (const n of data.nodes) {
      const o = new THREE.Object3D();
      o.name = n.name;
      this.objects.set(n.id, o);
      const parent = this.objects.get(n.parent);
      if (parent) parent.add(o);
      else if (keep(n) || above(n)) this.scene.add(o);
      if (keep(n) && (n as SceneNode & { blend?: string }).blend !== undefined) this.addSprite(n, o);
    }
    this.reset();
  }

  node(path: string): number | undefined {
    return this.byPath.get(path);
  }

  private addSprite(n: SceneNode, o: THREE.Object3D) {
    const blend = (n as { blend?: string }).blend;
    const material = new THREE.MeshBasicMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: blend === "additive" ? THREE.AdditiveBlending : THREE.NormalBlending,
      color: 0xffffff,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
    mesh.visible = false;
    o.add(mesh);
    const c = n.color ?? [1, 1, 1, 1];
    const slot: SpriteSlot = { node: n, mesh, geom: null, baseColor: new THREE.Color(c[0], c[1], c[2]), baseAlpha: c[3] };
    this.sprites.set(n.id, slot);
    if (n.sprite && this.data.sprites[n.sprite]) {
      const s = this.data.sprites[n.sprite];
      this.setSprite(n.id, { url: `${ANIM}/${s.file}`, w: s.w, h: s.h, pivot: s.pivot, ppu: s.ppu });
    }
  }

  /** A sprite the code sets (SpriteRenderer.sprite = …), drawn at its own size (px / ppu) about its pivot; a sliced or
   * tiled renderer (drawMode 1, 2) keeps its own size. */
  setSprite(id: number, s: RuntimeSprite | null) {
    const slot = this.sprites.get(id);
    if (!slot) return;
    if (!s) {
      slot.mesh.material.map = null;
      slot.geom = null;
      slot.mesh.visible = false;
      return;
    }
    const n = slot.node as SceneNode & { drawMode?: number; size?: [number, number] };
    const ppu = s.ppu ?? 100;
    const [px, py] = s.pivot ?? [0.5, 0.5];
    const [w, h] = n.drawMode && n.size ? n.size : [s.w / ppu, s.h / ppu];
    slot.geom = [w, h, px, py];
    slot.mesh.scale.set(w, h, 1);
    slot.mesh.position.set((0.5 - px) * w, (0.5 - py) * h, 0);
    void texture(s.url).then((t) => {
      if (slot.geom && slot.geom[0] === w && slot.geom[1] === h) {
        slot.mesh.material.map = t;
        slot.mesh.material.needsUpdate = true;
      }
    });
  }

  /** Every node back to the scene's stored state. */
  reset() {
    for (const n of this.data.nodes) {
      const o = this.objects.get(n.id)!;
      o.position.set(n.pos[0], n.pos[1], -n.pos[2]);
      o.rotation.set(THREE.MathUtils.degToRad(-n.euler[0]), THREE.MathUtils.degToRad(-n.euler[1]), THREE.MathUtils.degToRad(n.euler[2]), "YXZ");
      o.scale.set(n.scale[0], n.scale[1], n.scale[2]);
      o.visible = n.active;
    }
    for (const slot of this.sprites.values()) {
      slot.mesh.material.color.copy(slot.baseColor);
      slot.mesh.material.opacity = slot.baseAlpha;
      slot.mesh.renderOrder = ((slot.node.sortingLayerValue ?? 0) * 100000) + (slot.node.order ?? 0) * 10;
    }
  }

  /** A timeline frame: the stored state, then what the evaluated tracks set. */
  apply(pose: Pose) {
    this.reset();
    for (const [id, active] of pose.active) {
      const o = this.objects.get(id);
      if (o) o.visible = active;
    }
    const D = THREE.MathUtils.degToRad;
    for (const [id, props] of pose.props) {
      const o = this.objects.get(id);
      if (!o) continue;
      const slot = this.sprites.get(id);
      const tint = [1, 1, 1, 1];
      for (const [prop, v] of props) {
        switch (prop) {
          case "localPosition.x": o.position.x = v; break;
          case "localPosition.y": o.position.y = v; break;
          case "localPosition.z": o.position.z = -v; break;
          case "localEulerAngles.x": o.rotation.x = -D(v); break;
          case "localEulerAngles.y": o.rotation.y = -D(v); break;
          case "localEulerAngles.z": o.rotation.z = D(v); break;
          case "localScale.x": o.scale.x = v; break;
          case "localScale.y": o.scale.y = v; break;
          case "localScale.z": o.scale.z = v; break;
          // the renderer's colour sets a channel; the material's _Color tints on top (Sprites/Default multiplies both)
          case "m_Color.r": if (slot) slot.mesh.material.color.r = v; break;
          case "m_Color.g": if (slot) slot.mesh.material.color.g = v; break;
          case "m_Color.b": if (slot) slot.mesh.material.color.b = v; break;
          case "m_Color.a": if (slot) slot.mesh.material.opacity = v; break;
          case "material._Color.r": if (slot) tint[0] = v; break;
          case "material._Color.g": if (slot) tint[1] = v; break;
          case "material._Color.b": if (slot) tint[2] = v; break;
          case "material._Color.a": if (slot) tint[3] = v; break;
          case "m_SortingOrder": if (slot) slot.mesh.renderOrder = ((slot.node.sortingLayerValue ?? 0) * 100000) + v * 10; break;
        }
      }
      if (slot) {
        slot.mesh.material.color.multiply(new THREE.Color(tint[0], tint[1], tint[2]));
        slot.mesh.material.opacity *= tint[3];
      }
    }
    for (const slot of this.sprites.values()) slot.mesh.visible = !!slot.mesh.material.map;
  }

  resize(w: number, h: number) {
    this.renderer.setSize(w, h, false);
    // Unity keeps the vertical fov at any aspect
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    for (const slot of this.sprites.values()) {
      slot.mesh.geometry.dispose();
      slot.mesh.material.dispose();
    }
    this.renderer.dispose();
  }
}
