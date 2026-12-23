/**
 * A Hasu member's costume for the Project Sekai MV player (docs/pjsk-mv.md), set up the way the choreo viewer draws it
 * (LiveStage.loadModel / buildModel): the costume GLB from the bucket's 3d/costume/ (one pipeline with the story reader)
 * (the game's ASTC textures where the GPU takes them), the game's UberToon materials (memberToon.ts), the
 * face rig's expression controller (FaceRig), FaceBonesCopier, and the helper bones from the game's
 * SubBoneController (the live viewer reads those from the recordings; an MV has none, so they're solved
 * like the story reader does).
 *
 * An MV's inserts (copies of a dancer in some shots) are clones (clonePerformer). The game builds a
 * CharacterModel per MusicVideoData character entry, inserts included (CharacterNode.SetupAndBindCharacter →
 * ModelUtility.CreateCharacterModel, 7.1.1), each from the same face/body prefabs, so the instances share their
 * meshes and textures; a dancer and her insert can be on screen at once. Likewise a clone has its own skeleton,
 * materials and face rig and shares the geometry and textures (hasu-web-reader's LiveStage.cloneRig).
 */
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { assetUrl } from "../remoteAssets";
import type { PreviewModel } from "../live/costumeKit";
import { astcSupported, costumeKtx2Loader } from "../engine/astcSupport";
import { concertFaceShadow, hasUnityMaterials, prepareLiveCostume } from "../live/memberToon";
import { FaceRig, type FaceJson } from "../live/face";
import type { AvatarJson } from "../live/humanoid";
import { createFaceBonesCopier, recordedPairs, type FaceBonePairs } from "../engine/faceBonesCopier";
import { createSubBoneController } from "../engine/subBoneController";
import { hasDeferredMip0, isLoGlbUrl, loGlbUrls, noLoGlb, NoMip0, upgradable, upgradeDeferredMip0, type UpgradableGltf } from "../engine/deferredMip0";
import {
  createCostumeCloth, fetchCostumeClothJson, tagGltfOrigNames,
  type CostumeCloth, type CostumeClothJson, type ExternalCapsuleCollider,
} from "../engine/cloth";
import { bindObjectSpace, objectSpaceOf, toonGlobals } from "../engine/gameToonMaterial";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import { EYE_VERT, UBER_EYE_VERT } from "../engine/shaders/uberToonGame";

import { FOG_GLSL, stageLight, type CharacterLight } from "./stage/MvEnvironment";

const loader = new GLTFLoader().setKTX2Loader(costumeKtx2Loader());

const json = async <T>(url: string): Promise<T> => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return (await r.json()) as T;
};

/**
 * FaceBonesCopier's pairs for a costume: the ones export_costume.py records from the prefab's FaceBonesCopier (all 475
 * costumes have them), as GLTFLoader names the nodes. As LiveStage's faceBonePairs.
 */
function faceBonePairs(model: THREE.Object3D): FaceBonePairs {
  const name = THREE.PropertyBinding.sanitizeNodeName;
  const out: FaceBonePairs = {};
  for (const [k, [face, body]] of Object.entries(recordedPairs(model) ?? {}) as [keyof FaceBonePairs, [string, string]][]) {
    out[k] = [name(face), name(body)];
  }
  return out;
}

export interface HasuPerformer {
  costume: string;
  model: THREE.Object3D;
  avatar: AvatarJson;
  /** bone name prefix, e.g. "KahDeA_" */
  prefix: string;
  face: FaceRig | null;
  faceJson: FaceJson | null;
  /** the game's SubBoneController and FaceBonesCopier (afterPose runs both, plus secondary cloth physics) */
  subBones: (() => void) | null;
  copyFaceBones: (() => void) | null;
  cloth: CostumeCloth | null;
  clothJson: CostumeClothJson | null;
  /** drawn meshes with the exported glTF material they cut out by (the costume preview's silhouette) */
  cutouts: { mesh: THREE.Mesh; src: THREE.Material[]; array: boolean }[];
  /**
   * body eyes (FaceBonesCopier copies them onto the face rig): rest local rotation, and the parent's rest
   * rotation in the model's space, to turn the eyes about the head's own up and right axes
   */
  eyes: { bone: THREE.Object3D; rest: THREE.Quaternion; frame: THREE.Quaternion }[];
  /**
   * Her floor reflection (reflectionOf), outside `model` (a clone's rest poses go by traversal order): the stage adds
   * it beside her and turns it on with syncReflection each frame.
   */
  reflection: THREE.Group;
  /** the reflection drawn where she is and her meshes are, if `on` */
  syncReflection(on: boolean): void;
  /**
   * Her meshes a planar floor reflection draws (planarReflection.ts: the Character-Caster pass of PJSK's body, face and
   * hair shader; here the same toon meshes reflectionOf mirrors, not the outlines)
   */
  casters: THREE.Mesh[];
  /**
   * For the planar reflection's pass (on) and after it (off): the Character-Caster program is her toon colour without the
   * rim light (Hidden/Sekai/Live/Reflection's GLES3 program has none), so the rim is off while it draws
   */
  setCasterPass(on: boolean): void;
  /** the stage's fog on her (the MV stage's dancers; off for a preview elsewhere, which shares the fog uniforms) */
  setFog(on: boolean): void;
  /** run after the body is posed: helper bones, face rig, and secondary hair/skirt cloth physics */
  afterPose(t?: number, clothOn?: boolean, extraColliders?: readonly ExternalCapsuleCollider[]): void;
  /**
   * The MV's character light on her (PJSK's Character<n>AmbientLight): the toon shader's output overlay-blended
   * with `ambient` (.5 leaves it) and scaled by `intensity`, as PJSK's character shader does to its own colour
   * (Cleista's character-lighting.js). With it, the rim light added to her shaded colour before the ambient (the
   * toon program's SekaiCharacterRimLight term, as pjsk.cleista.cc's toon-material.js recovers it: no vertex-colour
   * mask on a Hasu costume, `_RimThreshold` .2, front faces only, the mesh's normals) and the outline passes' colour
   * = outline × a × (1 − blending) + lit outline × blending (outlineLightColor). Our mapping onto a Hasu costume: the
   * games have nothing to say about it. null: neutral.
   */
  setLight(light: CharacterLight | null): void;
  /** free what only this instance uses; the shared geometry and textures go with the last of them */
  dispose(): void;
  /** for clonePerformer: every node's rest transform (traversal order), and the shared assets */
  rest: { p: THREE.Vector3; q: THREE.Quaternion; s: THREE.Vector3 }[];
  assets: SharedAssets;
}

/** Geometry and textures shared by a costume and its clones, freed when the last user is disposed. */
interface SharedAssets {
  users: number;
  geometries: Set<THREE.BufferGeometry>;
  textures: Set<THREE.Texture>;
}


const materialsOf = (m: THREE.Mesh) => (Array.isArray(m.material) ? m.material : [m.material]);

/** PJSK's character light, run on the toon program's finished colour (gamma, as both games shade). */
const CHARACTER_LIGHT = `
uniform vec3 sekaiCharAmbient;
uniform float sekaiCharIntensity;
uniform float sekaiRimOn, sekaiRimRange, sekaiRimInfluence, sekaiRimUseShadow, sekaiRimEdge, sekaiRimSharpness, sekaiOutlineOn, sekaiOutlineBlending;
uniform vec4 sekaiRimColor, sekaiShadowRimColor, sekaiOutlineColor;
uniform vec3 sekaiRimDir;
uniform float sekaiBright, sekaiRimEmission;
uniform vec4 sekaiFogColor;
uniform float sekaiFogOn;
varying float vSekaiFog;
#ifdef SEKAI_RIM
varying vec3 vSekaiPos, vSekaiNormal;
float sekaiSmooth01(float x) { x = clamp(x, 0.0, 1.0); return x * x * (3.0 - 2.0 * x); }
float sekaiGammaToLinear(float v) { return v <= 0.04045 ? v / 12.92 : v < 1.0 ? pow((v + 0.055) / 1.055, 2.4) : pow(v, 2.2); }
vec3 sekaiRim() {
  float len = length(vSekaiNormal);
  // (PJSK draws front faces only; a mirrored copy's are the back faces, its winding flipped: reflectionOf)
#ifdef SEKAI_MIRRORED
  bool front = !gl_FrontFacing;
#else
  bool front = gl_FrontFacing;
#endif
  if (len < 1e-5 || !front) return vec3(0.0);
  vec3 n = vSekaiNormal / len;
  vec3 viewDir = normalize(cameraPosition - vSekaiPos);
  vec3 rimC = sekaiRimColor.rgb * sekaiRimColor.a;
  vec3 dir = normalize(sekaiRimDir);
  float dRim = dot(n, dir);
  float lo = sekaiRimSharpness - 1.0, hi = 1.0 - sekaiRimSharpness;
  float tShadow = sekaiSmooth01((dRim - lo) / max(hi - lo, 1e-5));
  rimC = mix(rimC, sekaiShadowRimColor.rgb * sekaiShadowRimColor.a, tShadow * step(0.5, sekaiRimUseShadow));
  float power = (10.0 - sekaiRimRange) * log2(1.0 - max(dot(n, viewDir), 0.0));
  float fres = power <= 127.0 ? exp2(power) : 0.0;
  float influence = sekaiGammaToLinear(sekaiRimInfluence);
  fres = mix(fres, fres * max(dot(viewDir, sekaiRimDir), 0.0), influence);
  fres = mix(fres, fres * (dRim < 0.05 ? 1.0 : -1.0), influence);
  return rimC * sekaiSmooth01((fres - 0.2) / max(sekaiRimEdge, 1e-5)); // _RimThreshold .2
}
#endif
void main() {
  hasuMain();
  if (sekaiBright > 0.5) {
    // the bloom's source (MvPost's bright pass): PJSK's toon program writes the lit colour × its costume's _ValueTex.g
    // (a glow mask Hasu costumes don't have) plus the rim × emission; we have the rim's part
    vec3 b = vec3(0.0);
#ifdef SEKAI_RIM
    if (sekaiRimOn > 0.5) b = sekaiRim() * sekaiRimEmission;
#endif
    gl_FragColor.rgb = b;
    return;
  }
  vec3 c = gl_FragColor.rgb;
#ifdef SEKAI_RIM
  if (sekaiRimOn > 0.5) c += sekaiRim();
#endif
  c = mix(2.0 * c * sekaiCharAmbient, 1.0 - 2.0 * (1.0 - c) * (1.0 - sekaiCharAmbient), step(vec3(0.5), c));
  c *= sekaiCharIntensity;
#ifdef SEKAI_OUTLINE
  if (sekaiOutlineOn > 0.5) c = sekaiOutlineColor.rgb * sekaiOutlineColor.a * (1.0 - sekaiOutlineBlending) + c * sekaiOutlineBlending;
#endif
  // the stage's fog (SekaiGlobalSettings; PJSK's toon base and outline passes fog toward its colour)
  ${FOG_GLSL.fragment("plain", "c", "1.0", "sekaiFogOn")}
  gl_FragColor.rgb = c;
}
`;

/**
 * Wrap a toon program's main in the character light, once: the forward passes with the rim (their world normal and
 * position passed on from the vertex stage), the outline passes with the outline colour.
 */
function lightToonProgram(mat: THREE.ShaderMaterial, outline: boolean) {
  if (mat.fragmentShader.includes("hasuMain")) return;
  // (not the eyes or their highlight cards: the game's eye pass has no rim)
  const eye = mat.vertexShader === EYE_VERT || mat.vertexShader === UBER_EYE_VERT || "uClip" in mat.uniforms;
  const rim = !outline && !eye && mat.vertexShader.includes("#include <skinning_vertex>") && /\bobjectNormal\b/.test(mat.vertexShader);
  if (rim) {
    mat.vertexShader = "varying vec3 vSekaiPos, vSekaiNormal;\n" + mat.vertexShader.replace(
      "#include <skinning_vertex>",
      "#include <skinning_vertex>\n  vSekaiPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\n  vSekaiNormal = normalize(mat3(modelMatrix) * objectNormal);",
    );
  }
  mat.vertexShader = FOG_GLSL.vertexDecl + mat.vertexShader.replace(/}\s*$/, `  ${FOG_GLSL.vertex}\n}`);
  const defines = rim ? "#define SEKAI_RIM\n" : outline ? "#define SEKAI_OUTLINE\n" : "";
  mat.fragmentShader = defines + mat.fragmentShader.replace(/void main\(\)\s*\{/, "void hasuMain() {") + CHARACTER_LIGHT;
}

/**
 * A dancer material outside the toon programs (a costume without Unity materials, a plain part): black in MvPost's
 * bright pass, as everything that isn't a bloom source, so it doesn't bloom at its full colour.
 */
function blackInBrightPass(mat: THREE.Material) {
  if (mat.userData.sekaiBrightBlack) return;
  mat.userData.sekaiBrightBlack = true;
  const before = mat.onBeforeCompile.bind(mat);
  const key = mat.customProgramCacheKey.bind(mat);
  mat.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    shader.uniforms.sekaiBright = stageLight.sekaiBright;
    shader.fragmentShader = "uniform float sekaiBright;\n" + shader.fragmentShader.replace(/}\s*$/, "  if (sekaiBright > 0.5) gl_FragColor = vec4(0.0, 0.0, 0.0, gl_FragColor.a);\n}");
  };
  mat.customProgramCacheKey = () => `${key()}-sekai-bright-black`;
  mat.needsUpdate = true;
}

/** the mirrored draws' clip-space mirror for the camera drawing them: P·V·S·V⁻¹·P⁻¹ (S: world y → −y), set before each */
const MIRROR = { value: new THREE.Matrix4() };
const FLIP_Y = new THREE.Matrix4().makeScale(1, -1, 1);
const MIRROR_SIDE = { [THREE.FrontSide]: THREE.BackSide, [THREE.BackSide]: THREE.FrontSide, [THREE.DoubleSide]: THREE.DoubleSide };

/**
 * A dancer's floor reflection as PJSK draws it (2026-12-22; docs/pjsk-mv.md, "Floor reflections"): its character
 * shaders' Reflection pass draws every body, face and hair mesh again in the opaque phase, after the characters, its
 * vertices mirrored about world y = 0 in the vertex program (so the light and normals stay hers), Cull Front; the stage's
 * LightMap-Reflection floors are drawn over it later, see-through by their _SubTex alpha. Here: each toon mesh but the
 * outlines again, with her own geometry, skeleton, blend-shape weights and uniforms, its clip position mirrored (MIRROR)
 * before the fog, the other faces culled. (PJSK also leaves out accessories, eyelashes and eye highlights; a Hasu
 * costume's parts aren't split that way, so all of them.)
 */
function reflectionOf(model: THREE.Object3D): { group: THREE.Group; pairs: [THREE.Mesh, THREE.Mesh][]; materials: THREE.Material[] } {
  const group = new THREE.Group();
  group.name = "reflection";
  const pairs: [THREE.Mesh, THREE.Mesh][] = [];
  const materials: THREE.Material[] = [];
  model.traverse((o) => {
    const src = o as THREE.Mesh;
    if (!src.isMesh || o.userData.toonOutlineOf) return;
    const list = materialsOf(src) as THREE.ShaderMaterial[];
    if (!list.length || !list.every((m) => m.isShaderMaterial && m.fragmentShader.includes("hasuMain"))) return;
    const mirrored = list.map((sm) => {
      const mm = sm.clone();
      // (her uniforms themselves: the light, fog and textures she's set to, and the mirror)
      sm.uniforms.sekaiMirror = MIRROR;
      mm.uniforms = sm.uniforms;
      mm.onBeforeCompile = sm.onBeforeCompile;
      const key = sm.customProgramCacheKey.bind(sm);
      mm.customProgramCacheKey = () => `${key()}-mirror`;
      const fog = sm.vertexShader.includes(FOG_GLSL.vertex);
      mm.vertexShader = "uniform mat4 sekaiMirror;\n" + (fog
        ? sm.vertexShader.replace(FOG_GLSL.vertex, `gl_Position = sekaiMirror * gl_Position;\n  ${FOG_GLSL.vertex}`)
        : sm.vertexShader.replace(/}\s*$/, "  gl_Position = sekaiMirror * gl_Position;\n}"));
      mm.side = MIRROR_SIDE[sm.side];
      mm.defines = { ...sm.defines, SEKAI_MIRRORED: "" };
      materials.push(mm);
      return mm;
    });
    const material = Array.isArray(src.material) ? mirrored : mirrored[0];
    const skinned = (src as THREE.SkinnedMesh).isSkinnedMesh;
    let copy: THREE.Mesh;
    if (skinned) {
      // at the scene's origin, bound like hers: her bones place it
      const s = src as THREE.SkinnedMesh;
      const c = new THREE.SkinnedMesh(s.geometry, material);
      c.bind(s.skeleton, s.bindMatrix);
      copy = c;
    } else {
      copy = new THREE.Mesh(src.geometry, material);
      copy.matrixAutoUpdate = copy.matrixWorldAutoUpdate = false;
    }
    copy.morphTargetInfluences = src.morphTargetInfluences;
    copy.morphTargetDictionary = src.morphTargetDictionary;
    copy.frustumCulled = false; // (below the floor, where her bounds aren't)
    copy.renderOrder = src.renderOrder;
    copy.onBeforeRender = (_r, _scene, camera) => {
      MIRROR.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(FLIP_Y)
        .multiply(camera.matrixWorld).multiply(camera.projectionMatrixInverse);
      if (!skinned) copy.matrixWorld.copy(src.matrixWorld);
    };
    group.add(copy);
    pairs.push([src, copy]);
  });
  return { group, pairs, materials };
}

/** whether an object and every parent up to `root` is visible */
function shownUnder(o: THREE.Object3D, root: THREE.Object3D): boolean {
  for (let n: THREE.Object3D | null = o; n; n = n.parent) {
    if (!n.visible) return false;
    if (n === root) return true;
  }
  return false;
}

function texturesOf(mat: THREE.Material, out: Set<THREE.Texture>) {
  for (const v of Object.values(mat)) if (v instanceof THREE.Texture) out.add(v);
  const u = (mat as THREE.ShaderMaterial).uniforms;
  if (u) for (const x of Object.values(u)) if (x?.value instanceof THREE.Texture) out.add(x.value);
}

/** The rest of a performer's setup, from a model at rest (a loaded costume, or a clone put back to rest). */
function finishPerformer(
  costume: string, model: THREE.Object3D, avatar: AvatarJson, faceJson: FaceJson | null,
  clothJson: CostumeClothJson | null,
  cutouts: HasuPerformer["cutouts"], assets: SharedAssets,
): HasuPerformer {
  const name = THREE.PropertyBinding.sanitizeNodeName;
  const prefix = avatar.nodes[avatar.hips].name.replace(/Hips$/, "");
  const rest: HasuPerformer["rest"] = [];
  model.traverse((o) => rest.push({ p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone() }));
  // set up from the rest pose, before anything moves the bones
  const subBones = createSubBoneController(model);
  const cloth = clothJson ? createCostumeCloth(model, clothJson) : null;
  const pairs = faceBonePairs(model);
  const spine = pairs.spine03;
  const copyFace = spine && model.getObjectByName(spine[0]) && model.getObjectByName(spine[1])
    ? createFaceBonesCopier(model, pairs) : null;
  model.updateMatrixWorld(true);
  const modelInvQ = model.getWorldQuaternion(new THREE.Quaternion()).invert();
  const eyes = (["LeftEye", "RightEye"] as const).flatMap((h) => {
    const i = avatar.bones[h];
    const bone = i !== undefined ? model.getObjectByName(name(avatar.nodes[i].name)) : null;
    if (!bone?.parent) return [];
    const frame = bone.parent.getWorldQuaternion(new THREE.Quaternion()).premultiply(modelInvQ);
    return [{ bone, rest: bone.quaternion.clone(), frame }];
  });
  // her own character light uniforms on every toon material (a clone's copies are replaced by hers)
  const light = {
    sekaiCharAmbient: { value: new THREE.Vector3(0.5, 0.5, 0.5) }, sekaiCharIntensity: { value: 1 },
    sekaiRimOn: { value: 0 }, sekaiRimColor: { value: new THREE.Vector4() }, sekaiShadowRimColor: { value: new THREE.Vector4() },
    sekaiRimUseShadow: { value: 1 }, sekaiRimDir: { value: new THREE.Vector3(0, 0, 1) }, sekaiRimRange: { value: 9 },
    sekaiRimInfluence: { value: 1 }, sekaiRimEdge: { value: 0.001 }, sekaiRimSharpness: { value: 0.5 }, sekaiOutlineOn: { value: 0 }, sekaiOutlineColor: { value: new THREE.Vector4(0, 0, 0, 1) },
    sekaiOutlineBlending: { value: 1 }, sekaiRimEmission: { value: 1 },
    // the stage's bright-pass switch (MvPost), shared with its materials
    sekaiBright: stageLight.sekaiBright,
    sekaiFogColor: stageLight.sekaiFogColor,
    sekaiFogFactor: stageLight.sekaiFogFactor,
    sekaiFogOn: { value: 0 },
  };
  model.traverse((o) => {
    if (!(o as THREE.Mesh).isMesh) return;
    for (const mat of materialsOf(o as THREE.Mesh)) {
      const sm = mat as THREE.ShaderMaterial;
      if (!sm.isShaderMaterial || !/void main\(\)|hasuMain/.test(sm.fragmentShader)) {
        blackInBrightPass(mat);
        continue;
      }
      lightToonProgram(sm, !!o.userData.toonOutlineOf);
      Object.assign(sm.uniforms, light);
    }
  });
  const reflection = reflectionOf(model);
  let disposed = false;
  let lastClothT = NaN;
  let rimOn = 0;
  return {
    costume,
    model,
    reflection: reflection.group,
    casters: reflection.pairs.map(([src]) => src),
    setCasterPass(on: boolean) {
      if (on) [rimOn, light.sekaiRimOn.value] = [light.sekaiRimOn.value, 0];
      else light.sekaiRimOn.value = rimOn;
    },
    setFog(on: boolean) {
      light.sekaiFogOn.value = on ? 1 : 0;
    },
    syncReflection(on: boolean) {
      reflection.group.visible = on && model.visible && !!model.parent;
      if (!reflection.group.visible) return;
      for (const [src, copy] of reflection.pairs) copy.visible = shownUnder(src, model);
    },
    avatar,
    prefix,
    face: faceJson ? new FaceRig(faceJson, model) : null,
    faceJson,
    subBones,
    copyFaceBones: copyFace,
    cloth,
    clothJson,
    cutouts,
    eyes,
    rest,
    assets,
    afterPose(t?: number, clothOn = true, extraColliders?: readonly ExternalCapsuleCollider[]) {
      subBones?.();
      copyFace?.();
      if (!cloth) return;
      if (!clothOn || t === undefined) {
        if (Number.isFinite(lastClothT)) {
          cloth.reset();
          cloth.update(0);
          lastClothT = NaN;
        }
        // the costume's own RotationConstraints (skirt groups turning with the thighs) still follow the pose
        if (!clothOn) cloth.pose();
        return;
      }
      const dt = Number.isFinite(lastClothT) ? t - lastClothT : 0;
      if (dt < -0.05 || dt > 0.25) {
        cloth.reset();
        cloth.update(0, extraColliders);
        lastClothT = t;
      } else if (dt > 0) {
        cloth.update(dt, extraColliders);
        lastClothT = t;
      } else {
        cloth.update(0, extraColliders);
        if (!Number.isFinite(lastClothT)) lastClothT = t;
      }
    },
    setLight(l) {
      light.sekaiCharAmbient.value.set(...(l?.ambient ?? ([0.5, 0.5, 0.5] as const)));
      light.sekaiCharIntensity.value = l?.intensity ?? 1;
      const rim = l?.rim, outline = l?.outline;
      light.sekaiRimOn.value = rim ? 1 : 0;
      if (rim) {
        light.sekaiRimColor.value.fromArray(rim.color);
        light.sekaiShadowRimColor.value.fromArray(rim.shadowColor);
        light.sekaiRimUseShadow.value = rim.useShadowColor ? 1 : 0;
        light.sekaiRimDir.value.copy(rim.dir);
        light.sekaiRimRange.value = rim.range;
        light.sekaiRimInfluence.value = rim.lightInfluence;
        light.sekaiRimEdge.value = rim.edgeSmoothness;
        light.sekaiRimSharpness.value = rim.shadowSharpness;
        light.sekaiRimEmission.value = rim.emission;
      }
      light.sekaiOutlineOn.value = outline ? 1 : 0;
      if (outline) {
        light.sekaiOutlineColor.value.fromArray(outline.color);
        light.sekaiOutlineBlending.value = outline.blending;
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      cloth?.dispose();
      model.removeFromParent();
      reflection.group.removeFromParent();
      for (const m of reflection.materials) m.dispose();
      const skeletons = new Set<THREE.Skeleton>();
      model.traverse((o) => {
        const m = o as THREE.SkinnedMesh;
        if (!m.isMesh) return;
        for (const mat of materialsOf(m)) mat.dispose();
        if (m.isSkinnedMesh) skeletons.add(m.skeleton);
      });
      for (const sk of skeletons) sk.dispose();
      if (--assets.users > 0) return;
      for (const g of assets.geometries) g.dispose();
      for (const t of assets.textures) t.dispose();
    },
  };
}

/**
 * Another instance of a loaded costume (an insert of the dancer wearing it): its own skeleton, materials (their
 * object space bound to its own bones), blendshape weights and face rig; the geometry and textures shared.
 */
export function clonePerformer(src: HasuPerformer): HasuPerformer {
  const model = cloneSkinned(src.model);
  const pairs: [THREE.Object3D, THREE.Object3D][] = [];
  const a: THREE.Object3D[] = [];
  const b: THREE.Object3D[] = [];
  src.model.traverse((o) => a.push(o));
  model.traverse((o) => b.push(o));
  const twin = new Map<THREE.Object3D, THREE.Object3D>();
  a.forEach((o, i) => {
    twin.set(o, b[i]);
    pairs.push([o, b[i]]);
  });
  // back to rest: the transfer, helper bones and gaze are measured from it
  b.forEach((o, i) => {
    const r = src.rest[i];
    if (!r) return;
    o.position.copy(r.p);
    o.quaternion.copy(r.q);
    o.scale.copy(r.s);
  });
  model.position.set(0, 0, 0);
  model.quaternion.identity();
  model.scale.set(1, 1, 1);
  model.visible = true;
  // own materials, sharing the textures and the toon shaders' global uniforms
  const own = (m: THREE.Material) => {
    const c = m.clone();
    c.onBeforeCompile = m.onBeforeCompile;
    c.customProgramCacheKey = m.customProgramCacheKey;
    const uniforms = (m as THREE.ShaderMaterial).uniforms;
    const copied = (c as THREE.ShaderMaterial).uniforms;
    if (uniforms && copied) {
      for (const k in uniforms) {
        if (toonGlobals[k] && uniforms[k] === toonGlobals[k]) copied[k] = toonGlobals[k];
        else if ((uniforms[k].value as THREE.Texture | null)?.isTexture) copied[k].value = uniforms[k].value;
      }
    }
    return c;
  };
  for (const [orig, copy] of pairs) {
    const om = orig as THREE.Mesh;
    const cm = copy as THREE.Mesh;
    if (!om.isMesh) continue;
    cm.material = Array.isArray(om.material) ? om.material.map(own) : own(om.material);
    cm.renderOrder = om.renderOrder;
    cm.frustumCulled = false;
    const space = objectSpaceOf(om);
    if (space) bindObjectSpace(cm, twin.get(space) ?? null);
  }
  // the outline passes follow their mesh's blendshapes (one weights array, as prepareLiveCostume links them)
  for (const [orig, copy] of pairs) {
    const of = orig.userData.toonOutlineOf as string | undefined;
    if (!of || !(copy as THREE.Mesh).isMesh) continue;
    const main = pairs.find(([o]) => o.name === of && o.parent === orig.parent && !o.userData.toonOutlineOf)?.[1] as THREE.Mesh | undefined;
    if (main) (copy as THREE.Mesh).morphTargetInfluences = main.morphTargetInfluences;
  }
  const cutouts = src.cutouts.map((c) => ({ ...c, mesh: twin.get(c.mesh) as THREE.Mesh }));
  src.assets.users++;
  return finishPerformer(src.costume, model, src.avatar, src.faceJson, src.clothJson, cutouts, src.assets);
}

/** A performer as the costume picker's preview model (costumePreview.ts): the MV player's and the front page's. */
export function performerPreviewModel(p: HasuPerformer, costume: string): PreviewModel {
  return {
    model: p.model, face: p.faceJson, copyFaceBones: p.copyFaceBones, faceCostume: costume,
    subBones: p.subBones, cutouts: p.cutouts, free: () => p.dispose(),
  };
}

/**
 * Costumes loaded from a lo GLB (deferredMip0.ts), waiting for their textures' top levels: put back one after another
 * once no costume is loading (as the live viewer's costumeKit does), so the upgrades don't hold up the other dancers'
 * first, smaller downloads.
 */
const topMips: { gltf: UpgradableGltf; url: string; alive: () => boolean; signal: AbortSignal; tries?: number }[] = [];
let costumesLoading = 0;
let draining = false;
async function drainTopMips() {
  if (draining) return;
  draining = true;
  try {
    while (topMips.length && costumesLoading === 0) {
      const next = topMips.shift()!;
      if (!next.alive()) continue;
      try {
        await upgradeDeferredMip0(next.gltf, next.url, { alive: next.alive, signal: next.signal });
      } catch (e) {
        // (logged there) a dropped connection: once more at the back, twice at most; a missing file keeps the lo levels
        if (!next.signal.aborted && !(e instanceof NoMip0) && (next.tries ?? 0) < 2) {
          topMips.push({ ...next, tries: (next.tries ?? 0) + 1 });
          await new Promise((r) => setTimeout(r, 2000));
        }
      }
    }
  } finally {
    draining = false;
  }
}

export async function loadHasuPerformer(costume: string): Promise<HasuPerformer> {
  costumesLoading++;
  try {
    return await loadPerformer(costume);
  } finally {
    costumesLoading--;
    void drainTopMips();
  }
}

async function loadPerformer(costume: string): Promise<HasuPerformer> {
  const dir = `/assets/3d/costume/${costume}`;
  // the cloth: null when the costume has none (404); any other failure is tried once more, then she dances without
  const clothUrl = assetUrl(`/assets/live/cloth/${costume}_cloth.json`);
  const [avatar, faceJson, clothJson] = await Promise.all([
    json<AvatarJson>(assetUrl(`${dir}/${costume}_avatar.json`)),
    json<FaceJson>(assetUrl(`/assets/live/face/${costume}_face.json`)).catch(() => null),
    fetchCostumeClothJson(clothUrl)
      .catch(() => fetchCostumeClothJson(clothUrl))
      .catch((e): CostumeClothJson | null => {
        console.warn(`[mv] ${costume}: cloth not loaded:`, e);
        return null;
      }),
  ]);
  // a lo GLB first where there is one (#257, #279: half-size textures, or 256 px on a slow connection, deferredMip0.ts's
  // loGlbUrls, the live viewer's and the reader's choice), its top levels put back after (drainTopMips); then the full
  // ASTC GLB, then the PNG one. The same URLs on the front page's preview and in the player, so its kept copies serve both.
  const astcUrl = assetUrl(`${dir}/${costume}_astc.glb`);
  const urls = [...(astcSupported() ? [...loGlbUrls(astcUrl), astcUrl] : []), assetUrl(`${dir}/${costume}.glb`)];
  let gltf = null;
  let from = "";
  for (const url of urls) {
    try {
      gltf = await loader.loadAsync(url);
      from = url;
      break;
    } catch (e) {
      // (a lo GLB that isn't there is left out from now on; a dropped download may be tried again next time)
      if (isLoGlbUrl(url) && String(e).includes("404")) noLoGlb(url);
      if (url === urls[urls.length - 1]) throw e;
    }
  }
  tagGltfOrigNames(gltf!);
  const model = gltf!.scene;
  const astc = model.userData.textureRows === "unity";
  const cutouts: HasuPerformer["cutouts"] = [];
  if (hasUnityMaterials(model)) {
    const costumeLook = await prepareLiveCostume(
      model, (i) => gltf!.parser.getDependency("texture", i) as Promise<THREE.Texture>, astc,
    );
    // the faces as a concert's lighting tracks set them (memberToon.ts's concertFaceShadow, the live viewer's #277): the
    // face's own shadow step never shows. Without it, under an MV's stage light a face drew a hard painted shadow
    // across it (Needle, 0063).
    concertFaceShadow(costumeLook.slots);
    // the costume look (LiveStage.applyLook): game material, object-space binding, outline, render order
    for (const g of costumeLook.meshes) {
      g.mesh.renderOrder = g.order;
      cutouts.push({ mesh: g.mesh, src: [g.src], array: false });
      if (g.outline) {
        g.outline.visible = true;
        g.outline.renderOrder = g.order + 0.5;
        cutouts.push({ mesh: g.outline, src: [], array: false });
      }
    }
  }
  const assets: SharedAssets = { users: 1, geometries: new Set(), textures: new Set() };
  model.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.frustumCulled = false;
    if (m.geometry) assets.geometries.add(m.geometry);
    for (const mat of materialsOf(m)) texturesOf(mat, assets.textures);
  });
  for (const c of cutouts) for (const mat of c.src) texturesOf(mat, assets.textures);
  const performer = finishPerformer(costume, model, avatar, faceJson, clothJson, cutouts, assets);
  if (hasDeferredMip0(gltf!)) queueTopMips(performer, upgradable(gltf!), from);
  return performer;
}

/**
 * Queue a lo-GLB costume's top levels (drainTopMips), wanted while she or a copy of her (clonePerformer: the textures are
 * shared) is still about; the last one freed takes the entry off the queue and stops its download. (Out of loadPerformer,
 * so the closures don't keep the parsed GLB that `upgradable` lets go of.)
 */
function queueTopMips(performer: HasuPerformer, gltf: UpgradableGltf, url: string) {
  const ac = new AbortController();
  const alive = () => performer.assets.users > 0;
  const entry = { gltf, url, alive, signal: ac.signal };
  const dispose = performer.dispose;
  performer.dispose = () => {
    dispose();
    if (alive()) return;
    ac.abort();
    const at = topMips.indexOf(entry);
    if (at >= 0) topMips.splice(at, 1);
  };
  topMips.push(entry);
}
