/**
 * A chibi dancer: spine-core's skeleton drawn with three.js as the game's Spine/Skeleton shader does.
 *
 * spine-threejs isn't used: it wants three below 0.185, and it honours the slots flagged multiply, which the game
 * doesn't (its skeleton assets have no blend-mode materials, so every slot draws with the one premultiplied blend).
 */
import {
  AnimationState, AnimationStateData, AtlasAttachmentLoader, ClippingAttachment, MeshAttachment, Physics, RegionAttachment, Skeleton,
  SkeletonBinary, SkeletonClipping, Texture, TextureAtlas, type SkeletonData, type TextureAtlasRegion,
} from "@esotericsoftware/spine-core";
import * as THREE from "three";
import { assetUrl } from "../../remoteAssets";
import { MIX, type Batch } from "./ui/batch";

/** The skeleton asset's own import scale and default mix (`ingame_chara_sd_spine_*`: 0.01 and 0.2 s in every one read). */
const SCALE = 0.01;
const DEFAULT_MIX = 0.2;
const QUAD = [0, 1, 2, 2, 3, 0];

/** spine-core asks the atlas pages for a texture; ours is a three.js one. */
class PageTexture extends Texture {
  setFilters() {}
  setWraps() {}
  dispose() {}
}

export interface DancerModel {
  data: SkeletonData;
  /** the atlas pages' */
  maps: THREE.Texture[];
}

async function get(url: string): Promise<Response> {
  const r = await fetch(assetUrl(url));
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r;
}

/** `key` is `<chara>_<spine id>`, e.g. 1033_045 (scripts/export_stage_spine.py). */
export async function loadDancer(key: string): Promise<DancerModel> {
  const base = `/assets/live/idol-stage/spine/${key}`;
  const skelFile = get(`${base}.skel`).then((r) => r.arrayBuffer());
  const atlas = new TextureAtlas(await (await get(`${base}.atlas`)).text());
  // premultiplied already: take the values as they are
  const images = await Promise.all(atlas.pages.map(async (p) => {
    const r = await get(`${base}${p.name.slice(`stage_idol_model_${key}`.length).replace(/\.png$/, "")}.webp`);
    return createImageBitmap(await r.blob(), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
  }));
  atlas.pages.forEach((p, i) => p.setTexture(new PageTexture(images[i])));
  const reader = new SkeletonBinary(new AtlasAttachmentLoader(atlas));
  reader.scale = SCALE;
  const data = reader.readSkeletonData(new Uint8Array(await skelFile));
  const maps = images.map((image) => {
    const map = new THREE.Texture(image);
    map.flipY = false;
    // a cut-in's is drawn at under half its size
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.magFilter = THREE.LinearFilter;
    map.needsUpdate = true;
    return map;
  });
  return { data, maps };
}

/** Spine/Skeleton: Blend One OneMinusSrcAlpha, Cull Off, ZWrite Off; texture × vertex colour, both premultiplied. The
 * project's colour space is gamma, so values go to the screen as they are. */
function material(map: THREE.Texture): THREE.RawShaderMaterial {
  return new THREE.RawShaderMaterial({
    uniforms: { map: { value: map } },
    vertexShader: `
      attribute vec2 position; attribute vec2 uv; attribute vec4 color;
      uniform mat4 modelViewMatrix, projectionMatrix;
      varying vec2 vUv; varying vec4 vColor;
      void main() { vUv = uv; vColor = color; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 0.0, 1.0); }`,
    fragmentShader: `
      precision mediump float;
      uniform sampler2D map; varying vec2 vUv; varying vec4 vColor;
      void main() { gl_FragColor = texture2D(map, vUv) * vColor; }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  });
}

/** One SkeletonAnimation: the skeleton, its animation tracks and its mesh. */
export class SpineMesh {
  readonly skeleton: Skeleton;
  readonly state: AnimationState;
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.RawShaderMaterial[]>;
  private position = new Float32Array(0);
  private uv = new Float32Array(0);
  private color = new Uint8Array(0);
  private index = new Uint16Array(0);
  private readonly pageOf: Map<unknown, number>;
  /** 43 models mask parts of themselves: what's drawn between the mask's slot and its end slot is cut to its shape */
  private readonly clipper = new SkeletonClipping();
  private world: number[] = [];

  constructor(readonly model: DancerModel, skin = "outline") {
    this.pageOf = new Map(model.maps.map((m, i) => [m.image, i]));
    this.skeleton = new Skeleton(model.data);
    this.skeleton.setSkinByName(skin);
    this.skeleton.setSlotsToSetupPose();
    const mixes = new AnimationStateData(model.data);
    mixes.defaultMix = DEFAULT_MIX;
    this.state = new AnimationState(mixes);
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), model.maps.map(material));
    this.mesh.frustumCulled = false;
    // what three.js sorts by: the dancer's own place, as Unity sorts a SortingGroup
    this.mesh.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 20);
  }

  /** SkeletonAnimation.Update + LateUpdate */
  update(dt: number): void {
    this.state.update(dt);
    this.state.apply(this.skeleton);
    this.skeleton.update(dt);
    this.skeleton.updateWorldTransform(Physics.update);
    this.draw();
  }

  private grow(vertices: number, indices: number): void {
    if (this.position.length >= vertices * 2 && this.index.length >= indices) return;
    const g = this.mesh.geometry;
    g.dispose(); // three.js can't grow a buffer it has uploaded
    const v = Math.ceil(vertices * 1.25);
    // a mask can cut a part into more pieces than were counted, half way through: what's written stays
    const more = <T extends Float32Array | Uint8Array | Uint16Array>(old: T, fresh: T): T => (fresh.set(old.subarray(0, fresh.length)), fresh);
    this.position = more(this.position, new Float32Array(v * 2));
    this.uv = more(this.uv, new Float32Array(v * 2));
    this.color = more(this.color, new Uint8Array(v * 4));
    this.index = more(this.index, new Uint16Array(Math.ceil(indices * 1.25)));
    g.setAttribute("position", new THREE.BufferAttribute(this.position, 2).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("uv", new THREE.BufferAttribute(this.uv, 2).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("color", new THREE.BufferAttribute(this.color, 4, true).setUsage(THREE.DynamicDrawUsage));
    g.setIndex(new THREE.BufferAttribute(this.index, 1).setUsage(THREE.DynamicDrawUsage));
  }

  private draw(): void {
    const { skeleton, clipper } = this;
    let vertices = 0;
    let indices = 0;
    for (const slot of skeleton.drawOrder) {
      const a = slot.bone.active ? slot.getAttachment() : null;
      if (a instanceof RegionAttachment) { vertices += 4; indices += 6; }
      else if (a instanceof MeshAttachment) { vertices += a.worldVerticesLength >> 1; indices += a.triangles.length; }
    }
    this.grow(vertices, indices);
    const geo = this.mesh.geometry;
    geo.clearGroups(); // a group per run of slots on one page, so the slots keep their order
    let page = 0;
    let from = 0;
    let v = 0;
    let i = 0;
    for (const slot of skeleton.drawOrder) {
      const a = slot.bone.active ? slot.getAttachment() : null;
      let n: number;
      let triangles: ArrayLike<number>;
      if (a instanceof ClippingAttachment) {
        clipper.clipStart(slot, a);
        continue;
      }
      if (!(a instanceof RegionAttachment || a instanceof MeshAttachment)) {
        clipper.clipEndWithSlot(slot);
        continue;
      }
      let uvs = a.uvs as ArrayLike<number>;
      const cut = clipper.isClipping();
      // (a mask may have cut the parts before into more than were counted)
      if (!cut) this.grow(v + (a instanceof RegionAttachment ? 4 : a.worldVerticesLength >> 1), i + (a instanceof RegionAttachment ? 6 : a.triangles.length));
      const to = cut ? this.world : this.position;
      const at = cut ? 0 : v * 2;
      if (a instanceof RegionAttachment) {
        n = 4;
        triangles = QUAD;
        a.computeWorldVertices(slot, to, at, 2);
      } else {
        n = a.worldVerticesLength >> 1;
        triangles = a.triangles;
        a.computeWorldVertices(slot, 0, a.worldVerticesLength, to, at, 2);
      }
      if (cut) {
        clipper.clipTrianglesUnpacked(this.world, triangles as number[], triangles.length, uvs as number[]);
        n = clipper.clippedVertices.length >> 1;
        triangles = clipper.clippedTriangles;
        uvs = clipper.clippedUVs;
        this.grow(v + n, i + triangles.length);
        this.position.set(clipper.clippedVertices, v * 2);
      }
      clipper.clipEndWithSlot(slot);
      if (!n) continue;
      const on = this.pageOf.get((a.region as TextureAtlasRegion).page.texture!.getImage())!;
      if (on !== page) {
        if (i > from) geo.addGroup(from, i - from, page);
        page = on;
        from = i;
      }
      this.uv.set(uvs, v * 2);
      // MeshGenerator: premultiplied vertex colours, cut to bytes
      const alpha = skeleton.color.a * slot.color.a * a.color.a * 255;
      const r = skeleton.color.r * slot.color.r * a.color.r * alpha;
      const g = skeleton.color.g * slot.color.g * a.color.g * alpha;
      const b = skeleton.color.b * slot.color.b * a.color.b * alpha;
      for (let k = v; k < v + n; k++) {
        this.color[k * 4] = r;
        this.color[k * 4 + 1] = g;
        this.color[k * 4 + 2] = b;
        this.color[k * 4 + 3] = alpha;
      }
      for (let k = 0; k < triangles.length; k++) this.index[i++] = triangles[k] + v;
      v += n;
    }
    clipper.clipEnd();
    if (i > from) geo.addGroup(from, i - from, page);
    for (const name of ["position", "uv", "color"]) geo.getAttribute(name).needsUpdate = true;
    geo.index!.needsUpdate = true;
  }

  /** Its triangles among a screen's others, instead of a mesh of its own. */
  into(batch: Batch, m: ArrayLike<number>): void {
    for (const g of this.mesh.geometry.groups)
      batch.triangles(this.position, this.uv, this.color, this.index, g.start, g.count, m, this.model.maps[g.materialIndex!], MIX.premultiplied);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    for (const m of this.mesh.material) m.dispose();
  }
}
