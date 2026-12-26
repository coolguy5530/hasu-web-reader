/**
 * The crowd's penlights (penlight/penlight.json + penlight.bin, scripts/export_pjsk_mv_penlight.py; 21 MVs), as the game
 * draws them: one mesh of every stick on `Sekai/Live/Brightness/FixedPenlight`, swung in its vertex program by eight
 * animation keys and coloured from eight colour keys, which the penlight timeline animates (PenlightParameter).
 *
 * - The sticks: the template drawn once per stick (instanced), at its pivot (Unity object space; the game's mesh holds
 *   every stick, position − normal being its pivot), with its vertex colour: x its swing jitter, y its rank against the
 *   view threshold (hidden past it), z its colour slot, w its animation slot, each × 128.
 * - PenlightParameter.Update (7.2.0, 0x52A4DD4), every frame: each animation key into a matrix (AnimKeyToMatrix,
 *   0x52A5244: the pitches and rolls × ROTATION_MULTIPLIER 1.7, yaw, elbow, centre, lengths, randomness), then the 128
 *   slots of `_ColorArray` filled by the keys' weights (slot i / 128 against the running sum of weight / total, each
 *   kind apart): rgb the colour key's colour, a the animation key's index / 255; then `_ViewThreshold`,
 *   `_ConsolidationRateY`, `_Intensity` (bloomIntensity) and `_BloomSat` from its fields.
 * - The program (shader/live's GLES3 FixedPenlight, the base variant): carried over line for line below, in Unity's object
 *   space, mirrored into glTF's at the end; opaque, depth written, back faces culled. Its colour: the texture's rgb × a
 *   plus the slot's colour × `_LightMask`, then the fog; the brightness target (SV_Target2) the colour × `_Intensity`
 *   saturated by `_BloomSat` about its luminance. Not played: the `_USE_PATTERN_TEXTURE` variant (only Hello, Happy
 *   World!'s [0536] penlights use it; drawn with the base one).
 */
import * as THREE from "three";
import { FOG_GLSL, stageLight, unityFiltering, unityWrap, type UnitySampler } from "./MvEnvironment";
import { animatedBool, blend, groupTracks, sampleGroup, type Track } from "./tracks";

type Rgba = { r: number; g: number; b: number; a: number };
type V2 = { x: number; y: number };
type V3 = { x: number; y: number; z: number };
interface ColorKey { node: string | null; weight: number; color: Rgba }
interface AnimationKey {
  node: string | null; weight: number; armPitch: number; armRoll: number; handPitch: number; handRoll: number; yawOffset: number;
  elbowPosition: V3; centerPosition: V2; armRandomness: V2; handRandomness: V2; yawRandomness: number; armLength: number; handLength: number;
}
interface Parameter { viewThreshold: number; bloomIntensity: number; BloomSatMultiplier: number; consolidationRateY: number }
interface TextureSpec { uri: string; scale?: number[]; offset?: number[]; sampler?: UnitySampler; mipCount?: number }
export interface PenlightsJson {
  format: string;
  node: string;
  /** the prefab's own switches, where they're off */
  active?: boolean;
  rendererEnabled?: boolean;
  /** the prefab root's transform under the MV's root (glTF axes) */
  transform?: { position: number[]; rotation: number[]; scale: number[] };
  parameter: Parameter;
  colors: (ColorKey | null)[];
  animationKeys: (AnimationKey | null)[];
  /** the nodes with an Animator: the only ones the timeline animates */
  animated: string[];
  material: { textures: Record<string, TextureSpec> };
  sticks: number;
  template: { offsets: number[]; uvs: number[]; indices: number[] };
  tracks: Track[];
}

export interface Penlights {
  root: THREE.Object3D;
  /** the keys and parameter at song time t, into the material */
  update(t: number): void;
  dispose(): void;
}

// PenlightParameter's static constructor (0x52A58A8)
const COLOR_COUNT = 8, ANIM_COUNT = 8, ROTATION_MULTIPLIER = Math.fround(1.7), WEIGHT_TEX_SIZE = 128;

const VERTEX = /* glsl */ `
uniform vec4 colorArray[128];
uniform mat4 animationKey[8];
uniform float viewThreshold, consolidationRateY;
uniform vec4 mainTexST;
attribute vec3 stickOffset;
attribute vec3 stickPivot;
attribute vec4 stickColor;
varying vec2 vUv;
varying vec4 vSlotColor;
${FOG_GLSL.vertexDecl}
void main() {
  // (the game's in_POSITION0 / in_NORMAL0: the stick's vertex and its offset from the pivot)
  vec3 P = stickPivot + stickOffset, N = stickOffset;
  vec4 C = stickColor;
  vec3 u_xlat16_0 = C.wxz * vec3(128.0, 6.28299999, 128.0);
  ivec2 u_xlatu1 = ivec2(u_xlat16_0.xz);
  u_xlat16_0.x = sin(u_xlat16_0.y);
  u_xlatu1 = min(u_xlatu1, ivec2(127));
  float u_xlat16_8 = 255.0 * colorArray[u_xlatu1.x].w;
  vSlotColor = colorArray[u_xlatu1.y];
  mat4 K = animationKey[int(u_xlat16_8)];
  vec3 u_xlat9 = P + (-N);
  vec4 u_xlat2, u_xlat4;
  vec3 u_xlat3, u_xlat5, u_xlat7;
  vec2 u_xlat6;
  float u_xlat10, u_xlat18, u_xlat19, u_xlat26;
  u_xlat2.x = (-u_xlat9.x) + (-K[2].z);
  u_xlat10 = (-u_xlat9.z) + (-K[3].z);
  u_xlat18 = max(abs(u_xlat10), abs(u_xlat2.x));
  u_xlat18 = 1.0 / u_xlat18;
  u_xlat26 = min(abs(u_xlat10), abs(u_xlat2.x));
  u_xlat18 = u_xlat18 * u_xlat26;
  u_xlat26 = u_xlat18 * u_xlat18;
  u_xlat3.x = u_xlat26 * 0.0208350997 + -0.0851330012;
  u_xlat3.x = u_xlat26 * u_xlat3.x + 0.180141002;
  u_xlat3.x = u_xlat26 * u_xlat3.x + -0.330299497;
  u_xlat26 = u_xlat26 * u_xlat3.x + 0.999866009;
  u_xlat3.x = u_xlat26 * u_xlat18;
  u_xlat3.x = u_xlat3.x * -2.0 + 1.57079637;
  u_xlat3.x = abs(u_xlat10) < abs(u_xlat2.x) ? u_xlat3.x : 0.0;
  u_xlat18 = u_xlat18 * u_xlat26 + u_xlat3.x;
  u_xlat26 = u_xlat10 < (-u_xlat10) ? -3.14159274 : 0.0;
  u_xlat18 = u_xlat26 + u_xlat18;
  u_xlat26 = min(u_xlat10, u_xlat2.x);
  u_xlat2.x = max(u_xlat10, u_xlat2.x);
  bool u_xlatb2 = u_xlat2.x >= (-u_xlat2.x) && u_xlat26 < (-u_xlat26);
  u_xlat2.x = u_xlatb2 ? (-u_xlat18) : u_xlat18;
  u_xlat2.x = u_xlat2.x < 0.0 ? u_xlat2.x + 6.28299999 : u_xlat2.x;
  u_xlat16_8 = C.x + -0.5;
  u_xlat10 = u_xlat16_8 * K[3].y + K[0].y;
  u_xlat2.x = u_xlat10 * 6.28299999 + u_xlat2.x;
  u_xlat3.x = sin(u_xlat2.x);
  u_xlat4.x = cos(u_xlat2.x);
  u_xlat2.x = sin(-u_xlat2.x);
  u_xlat2.z = u_xlat3.x;
  u_xlat2.y = u_xlat4.x;
  u_xlat26 = u_xlat16_8 * K[2].w + K[2].x;
  u_xlat26 = sin(u_xlat26);
  u_xlat3.x = sin(-u_xlat26);
  u_xlat4.x = sin(u_xlat26);
  u_xlat5.x = cos(u_xlat26);
  u_xlat3.y = u_xlat5.x;
  u_xlat3.z = u_xlat4.x;
  u_xlat4.yzw = (-u_xlat9.xyz) + P;
  u_xlat4.x = u_xlat4.z + K[1].z;
  u_xlat5.y = dot(u_xlat3.yx, u_xlat4.xw);
  u_xlat3.y = dot(u_xlat3.zy, u_xlat4.xw);
  u_xlat5.x = u_xlat4.y;
  u_xlat26 = u_xlat16_8 * K[3].w + K[3].x;
  u_xlat26 = sin(u_xlat26);
  u_xlat4.x = sin(u_xlat26);
  u_xlat6.x = cos(u_xlat26);
  u_xlat7.x = sin(-u_xlat26);
  u_xlat7.z = u_xlat4.x;
  u_xlat7.y = u_xlat6.x;
  u_xlat26 = dot(u_xlat7.zy, u_xlat5.xy);
  u_xlat4.x = dot(u_xlat7.yx, u_xlat5.xy);
  u_xlat19 = K[0].z + (-K[1].z);
  u_xlat3.x = u_xlat26 + u_xlat19;
  u_xlat26 = u_xlat16_8 * K[0].w + K[0].x;
  u_xlat19 = u_xlat16_8 * K[1].w + K[1].x;
  u_xlat19 = sin(u_xlat19);
  u_xlat26 = sin(u_xlat26);
  u_xlat5.x = sin(-u_xlat26);
  u_xlat6.x = sin(u_xlat26);
  u_xlat7.x = cos(u_xlat26);
  u_xlat5.y = u_xlat7.x;
  u_xlat5.z = u_xlat6.x;
  u_xlat6.y = dot(u_xlat5.zy, u_xlat3.xy);
  u_xlat4.y = dot(u_xlat5.yx, u_xlat3.xy);
  u_xlat5.x = sin(-u_xlat19);
  u_xlat3.x = sin(u_xlat19);
  u_xlat7.x = cos(u_xlat19);
  u_xlat5.y = u_xlat7.x;
  u_xlat5.z = u_xlat3.x;
  u_xlat26 = dot(u_xlat5.zy, u_xlat4.xy);
  u_xlat6.x = dot(u_xlat5.yx, u_xlat4.xy);
  u_xlat3.y = u_xlat26 + (-K[0].z);
  u_xlat3.x = dot(u_xlat2.yz, u_xlat6.xy);
  u_xlat3.z = dot(u_xlat2.xy, u_xlat6.xy);
  u_xlat2.xyz = (-u_xlat9.xyz) + u_xlat3.xyz;
  u_xlat2.x = sqrt(dot(u_xlat2.xyz, u_xlat2.xyz));
  u_xlat10 = u_xlat2.x + (-K[2].y);
  u_xlat2.x = clamp(u_xlat10 / u_xlat2.x, 0.0, 1.0);
  u_xlat2.x = u_xlat2.x * u_xlat2.x * (u_xlat2.x * -2.0 + 3.0);
  u_xlat2.xyz = u_xlat9.xyz * u_xlat2.xxx + u_xlat3.xyz;
  float lifted = u_xlat2.y + K[1].y;
  u_xlat2.w = u_xlat16_0.x * consolidationRateY + lifted;
  // shown up to the view threshold (rank 0 never)
  float shown = viewThreshold >= C.y && C.y > 0.0 ? 1.0 : 0.0;
  vec3 unityPos = u_xlat9 * (1.0 - shown) + u_xlat2.xwz * shown;
  // Unity's object space into glTF's (x mirrored; the triangles are flipped to match)
  gl_Position = projectionMatrix * modelViewMatrix * vec4(-unityPos.x, unityPos.y, unityPos.z, 1.0);
  vUv = uv * mainTexST.xy + mainTexST.zw;
  ${FOG_GLSL.vertex}
}`;

const FRAGMENT = /* glsl */ `
uniform sampler2D mainTex, lightMask;
uniform float intensity, bloomSat;
uniform float sekaiBright;
varying vec2 vUv;
varying vec4 vSlotColor;
${FOG_GLSL.fragmentDecl}
void main() {
  vec4 tex = texture2D(mainTex, vUv);
  vec3 c = vSlotColor.rgb * texture2D(lightMask, vUv).rgb + tex.a * tex.rgb;
  ${FOG_GLSL.fragment("plain", "c", "1.0")}
  if (sekaiBright > 0.5) {
    // SV_Target2: × _Intensity, saturated × _BloomSat about its luminance
    vec3 b = c * intensity;
    float lum = dot(b, vec3(0.212672904, 0.715152204, 0.0721750036));
    c = vec3(bloomSat) * (b - vec3(lum)) + vec3(lum);
  }
  gl_FragColor = vec4(c, 1.0);
}`;

/** The MV's penlights (base: the MV's `penlight` folder), or null when it has none. */
export async function loadPenlights(base: string, signal?: AbortSignal): Promise<Penlights | null> {
  const r = await fetch(`${base}/penlight.json`, { signal });
  if (!r.ok) return null;
  const json = (await r.json()) as PenlightsJson;
  const rb = await fetch(`${base}/penlight.bin`, { signal });
  if (!rb.ok) throw new Error(`penlight.bin: ${rb.status}`);
  const bin = await rb.arrayBuffer();
  const n = json.sticks;
  if (bin.byteLength !== n * 16) throw new Error(`penlight.bin: ${bin.byteLength} bytes for ${n} sticks`);
  const loader = new THREE.TextureLoader();
  const load = async (slot: string) => {
    const spec = json.material.textures[slot];
    if (!spec) return null;
    const tex = await loader.loadAsync(`${base}/${spec.uri}`);
    // (raw, as the game multiplies texels as stored; Unity uv, the image bottom-up as TextureLoader's flipY gives)
    tex.colorSpace = THREE.NoColorSpace;
    tex.wrapS = unityWrap(spec.sampler?.m_WrapU);
    tex.wrapT = unityWrap(spec.sampler?.m_WrapV);
    unityFiltering(tex, spec);
    return tex;
  };
  const [mainTex, lightMask] = await Promise.all([load("_MainTex"), load("_LightMask")]);
  const st = json.material.textures._MainTex;

  const geometry = new THREE.InstancedBufferGeometry();
  const t = json.template;
  geometry.setAttribute("stickOffset", new THREE.Float32BufferAttribute(t.offsets, 3));
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(t.offsets, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(t.uvs, 2));
  // (the winding flipped with the mirror into glTF axes)
  const idx: number[] = [];
  for (let i = 0; i + 2 < t.indices.length; i += 3) idx.push(t.indices[i], t.indices[i + 2], t.indices[i + 1]);
  geometry.setIndex(idx);
  geometry.setAttribute("stickPivot", new THREE.InstancedBufferAttribute(new Float32Array(bin, 0, n * 3), 3));
  geometry.setAttribute("stickColor", new THREE.InstancedBufferAttribute(new Uint8Array(bin, n * 12, n * 4), 4, true));
  geometry.instanceCount = n;

  const colorArray = Array.from({ length: WEIGHT_TEX_SIZE }, () => new THREE.Vector4());
  const animationKey = Array.from({ length: ANIM_COUNT }, () => new THREE.Matrix4().set(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0));
  const uniforms = {
    colorArray: { value: colorArray },
    animationKey: { value: animationKey },
    viewThreshold: { value: json.parameter.viewThreshold },
    consolidationRateY: { value: json.parameter.consolidationRateY },
    intensity: { value: json.parameter.bloomIntensity },
    bloomSat: { value: json.parameter.BloomSatMultiplier },
    mainTexST: { value: new THREE.Vector4(...(st?.scale ?? [1, 1]), ...(st?.offset ?? [0, 0])) },
    mainTex: { value: mainTex },
    lightMask: { value: lightMask },
    sekaiBright: stageLight.sekaiBright,
    sekaiFogColor: stageLight.sekaiFogColor,
    sekaiFogFactor: stageLight.sekaiFogFactor,
  };
  const material = new THREE.ShaderMaterial({ name: "penlight", uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT, side: THREE.FrontSide });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = json.node;
  mesh.frustumCulled = false; // (the sticks move in the vertex program)
  // the game's queue (Geometry+1): after the stage's opaques
  mesh.renderOrder = 1;
  const root = new THREE.Group();
  root.name = "Penlight";
  root.add(mesh);
  const rest = json.transform ?? { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };

  // the keys' own values, and the timeline's tracks on the animated nodes, layered in track order
  const animated = new Set(json.animated);
  // (the root's transform, renderer and active switches apart: PenlightParameter's `enabled` goes with the renderer in
  // the one MV that switches it, 0610, and a key's GameObject's `active` doesn't change what Update reads from it)
  const ROOT = new Set(["position", "quaternion", "scale", "rendererEnabled", "active"]);
  // (groupTracks keeps the export's order: the timeline's tracks as walked, an override after its parent)
  const all = groupTracks(json.tracks.filter((tr) => animated.has(tr.target)));
  const groups = all.filter((g) => !ROOT.has(g[0].property) && g[0].property !== "enabled").map((g) => ({ g, path: g[0].property.split(".") }));
  const rootGroups = all.filter((g) => g[0].target === json.node && ROOT.has(g[0].property));
  const colors = json.colors.map((c) => (c ? structuredClone(c) : null));
  const anims = json.animationKeys.map((k) => (k ? structuredClone(k) : null));
  const param = { ...json.parameter };
  const objects = new Map<string, Record<string, unknown>>();
  for (const k of [...colors, ...anims]) if (k?.node) objects.set(k.node, k as unknown as Record<string, unknown>);
  objects.set(json.node, param as unknown as Record<string, unknown>);
  /** each field back to the prefab's value (the tracks then set this frame's), in place */
  const restore = (to: Record<string, unknown>, from: Record<string, unknown>) => {
    for (const k in from) {
      const v = from[k];
      if (v && typeof v === "object") Object.assign(to[k] as object, v);
      else to[k] = v;
    }
  };
  const reset = () => {
    json.colors.forEach((c, i) => c && colors[i] && restore(colors[i] as unknown as Record<string, unknown>, c as unknown as Record<string, unknown>));
    json.animationKeys.forEach((k, i) => k && anims[i] && restore(anims[i] as unknown as Record<string, unknown>, k as unknown as Record<string, unknown>));
    Object.assign(param, json.parameter);
  };
  const state: Record<string, number | number[]> = {};
  const get = (o: Record<string, unknown>, path: string[]) => path.reduce<unknown>((v, k) => (v as Record<string, unknown>)?.[k], o);
  const set = (o: Record<string, unknown>, path: string[], v: number) => {
    let x = o;
    for (const k of path.slice(0, -1)) x = x[k] as Record<string, unknown>;
    x[path[path.length - 1]] = v;
  };

  const sumOf = (keys: ({ weight: number } | null)[]) => keys.reduce((s, k) => s + (k ? k.weight : 0), 0);
  return {
    root,
    update(time) {
      reset();
      // the root: its own transform, then its tracks
      state.position = rest.position;
      state.quaternion = rest.rotation;
      state.scale = rest.scale;
      state.rendererEnabled = json.rendererEnabled === false ? 0 : 1;
      state.active = json.active === false ? 0 : 1;
      for (const g of rootGroups) {
        const r = sampleGroup(g, time);
        if (r) state[g[0].property] = blend(state[g[0].property], r.value, r.weight, g[0].property === "quaternion");
      }
      root.position.fromArray(state.position as number[]);
      root.quaternion.fromArray(state.quaternion as number[]);
      root.scale.fromArray(state.scale as number[]);
      root.visible = animatedBool(state.active as number);
      mesh.visible = animatedBool(state.rendererEnabled as number);
      for (const { g, path } of groups) {
        const o = objects.get(g[0].target);
        if (!o) continue;
        const s = sampleGroup(g, time);
        if (!s || typeof s.value !== "number") continue;
        const base = get(o, path);
        if (typeof base === "number") set(o, path, blend(base, s.value, s.weight) as number);
      }
      // AnimKeyToMatrix: the elements as Unity's Matrix4x4 stores them (column-major), which three's are too
      for (let i = 0; i < ANIM_COUNT; i++) {
        const k = anims[i];
        if (!k) continue;
        const e = animationKey[i].elements;
        e[0] = k.armPitch * ROTATION_MULTIPLIER; e[4] = k.armRoll * ROTATION_MULTIPLIER;
        e[8] = k.handPitch * ROTATION_MULTIPLIER; e[12] = k.handRoll * ROTATION_MULTIPLIER;
        e[1] = k.yawOffset; e[5] = k.elbowPosition.y; e[9] = k.elbowPosition.z; e[13] = k.yawRandomness;
        e[2] = k.armLength; e[6] = k.handLength; e[10] = k.centerPosition.x; e[14] = k.centerPosition.y;
        e[3] = k.armRandomness.x; e[7] = k.armRandomness.y; e[11] = k.handRandomness.x; e[15] = k.handRandomness.y;
      }
      // the slots by the keys' weights (a total of 0 counts as 1)
      const colorSum = sumOf(colors) || 1, animSum = sumOf(anims) || 1;
      let ci = 0, ai = 0;
      let cEdge = (colors[0]?.weight ?? 0) / colorSum, aEdge = (anims[0]?.weight ?? 0) / animSum;
      for (let i = 0; i < WEIGHT_TEX_SIZE; i++) {
        const f = Math.fround(i / WEIGHT_TEX_SIZE);
        // (a key that didn't resolve counts as weight 0)
        while (f > cEdge && ci + 1 < COLOR_COUNT) cEdge += (colors[++ci]?.weight ?? 0) / colorSum;
        while (f > aEdge && ai + 1 < ANIM_COUNT) aEdge += (anims[++ai]?.weight ?? 0) / animSum;
        const c = colors[ci]?.color ?? { r: 1, g: 1, b: 1 };
        colorArray[i].set(c.r, c.g, c.b, ai / 255);
      }
      uniforms.viewThreshold.value = param.viewThreshold;
      uniforms.consolidationRateY.value = param.consolidationRateY;
      uniforms.intensity.value = param.bloomIntensity;
      uniforms.bloomSat.value = param.BloomSatMultiplier;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      mainTex?.dispose();
      lightMask?.dispose();
    },
  };
}
