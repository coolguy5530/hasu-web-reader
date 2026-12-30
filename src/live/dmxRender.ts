/**
 * Draws the moving lights the DMX engine (dmx.ts) plays, on the venue GLB's own nodes (matched by
 * their Transform path ids, node extras.pid):
 *
 * - Pan/tilt: FixturePropertySetter.InternalSetPan/Tilt (0x4FC18B8 / 0x4FC19DC) set
 *   localRotation = AngleAxis(angle, localRotation × axis). Every pan/tilt node's rest rotation is about
 *   its own axis, so that is AngleAxis(angle, axis).
 * - Beam cone (Inspix/InGame/Light/BeamCylinder): InternalSetBeamScale (0x4FC1EF8) scales the beam
 *   transform to (D × shaperX, range, D × shaperY), D = 2 tan(zoom / 2) range + sourceDiameter, and
 *   sets _SourceDiameter = sourceDiameter / D, _Zoom; colour and dimmer go to _BaseColor (rgb, a = dim)
 *   through Color32 (clamped and quantized). The shader is the game's compiled program, ported below.
 * - Floor pool (Inspix/InGame/Light/BeamDecal): a projector volume. InternalSetGoboScale (0x4FC2120)
 *   sizes it from goboRangeMin..Max along the beam; the shader reconstructs each pixel's scene
 *   position from the depth buffer (_LowResolutionDepthTex) and draws the gobo texture where it lies
 *   inside the volume, blended DstColor/One or One/One (_SrcBlend, which effects switch). The venue
 *   has no other light: its only Light is ChLight (members, layer 21), so these decals are the pools.
 *   The game draws them with the "IgnoreAvatarDecal" LowResolutionRenderFeature (APK resources.assets,
 *   passTag BeamDecal, BeforeRenderingTransparents, half resolution, blended back bilinearly where the
 *   stencil is 0), so they never land on the members; renderers on layer 25 (IgnoreBeamDecal: chairs,
 *   seat floor, stage edge, speakers) don't get them either. Here the same result comes from the draw
 *   order: venue receivers, then the pools (depth from the receivers only), then members and the
 *   layer-25 renderers over them. The pools are drawn at full resolution (no blocky upsampling),
 *   depth-tested GreaterEqual against the receivers (an exact cull of the volume's empty footprint),
 *   and the receivers' depth is redrawn only when a view's camera or size changes (they never move).
 *   Most receivers end up in venue batches (venueBatch.ts), so the depth pass is a few multi-draws.
 * - Densyoku string lights and objects (Shader Graphs/RS_DensyokuLight, _2506, _2508, _2510,
 *   RS_DensyokuSphereLight_2603: each version its own program, densyokuProgram): the setter's _BaseColor on their mesh.
 * Renderers are enabled while dim > minimumDim (strobe applied first, CalculateStrobeFade 0x4FC4B6C).
 */
import * as THREE from "three";
import type { DmxEngine, DmxFixtureJson, DmxMaterialJson, Fixture, VlbClipData } from "./dmx";

/** Unity BlendMode -> three blend factor */
const BLEND: Record<number, THREE.BlendingSrcFactor> = {
  0: THREE.ZeroFactor, 1: THREE.OneFactor, 2: THREE.DstColorFactor, 3: THREE.SrcColorFactor,
  4: THREE.OneMinusDstColorFactor, 5: THREE.SrcAlphaFactor, 6: THREE.OneMinusSrcColorFactor,
  7: THREE.DstAlphaFactor, 8: THREE.OneMinusDstAlphaFactor, 9: THREE.SrcAlphaSaturateFactor,
  10: THREE.OneMinusSrcAlphaFactor,
};
/** Unity CullMode (0 off, 1 front, 2 back) -> the side three draws */
const SIDE = [THREE.DoubleSide, THREE.BackSide, THREE.FrontSide];
/** The layer DMX meshes draw on, left out of the decals' depth pass. */
export const DMX_LAYER = 3;
/** Layers of the pools' receivers in their depth pass, by how it draws them: front-, double- or
 *  back-sided with a shared depth-only material, or alpha-tested with their own (cutout kept). */
const RECEIVER_LAYERS = { front: 4, double: 5, back: 6, alpha: 7 } as const;
/** What the game's _CameraDepthTexture has beyond the receivers: the members (the "Avatar" RenderObjects
 *  feature draws them at AfterRenderingOpaques, before URP copies the depth at AfterRenderingSkybox), their
 *  props and the layer-25 renderers. The flares' occlusion test and the VLBs' depth blend read it. */
export const OCCLUDER_LAYER = 8;

/** Put a member's (or her prop's) meshes in the flares' and VLBs' depth, outline twins aside (same surface). */
export function markOccluder(root: THREE.Object3D) {
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh && !o.userData.toonOutlineOf) o.layers.enable(OCCLUDER_LAYER);
  });
}

/** Color32 round trip (FixturePropertySetter.SetColor, 0x4FC500C) */
const c32 = (x: number) => Math.round(Math.min(1, Math.max(0, x)) * 255) / 255;

// Shared header: work in Unity space (the GLB is mirrored in x), as the game's programs do.
const UNITY_SPACE = /* glsl */ `
const mat4 S = mat4(-1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0);
`;

const BEAM_VERT = /* glsl */ `
${UNITY_SPACE}
uniform vec4 _BaseMap_ST;
uniform float _BaseScroll;
uniform float _SourceDiameter;
uniform float _FresnelPower;
varying vec4 vT0;
varying vec4 vT1;
void main() {
  // BeamCylinder vertex program (Metal source in the shader bundle), unity_ObjectToWorld = S M S
  mat4 O2W = S * modelMatrix * S;
  mat4 W2O = inverse(O2W);
  vec4 P = vec4(-position.x, position.y, position.z, 1.0);
  vec3 Nn = vec3(-normal.x, normal.y, normal.z);
  vec3 cam = vec3(-cameraPosition.x, cameraPosition.y, cameraPosition.z);
  float x0 = min(P.y, 0.0);
  x0 = min(-x0, 1.0);
  vec3 x7 = P.yyy * O2W[1].xyz;
  float sn = sin(_BaseScroll);
  float cs = cos(_BaseScroll);
  vec3 r3 = vec3(-sn, cs, sn);
  vec4 x1 = vec4(dot(r3.yx, P.xz), P.y, dot(r3.zy, P.xz), 1.0);
  vec3 x2 = vec3(dot(r3.yx, Nn.xz), Nn.y, dot(r3.zy, Nn.xz));
  x7 = O2W[0].xyz * x1.x + x7;
  x7 = O2W[2].xyz * x1.z + x7;
  x7 = x7 + O2W[3].xyz;
  vec4 x4 = vec4(O2W[0].zxy * _SourceDiameter, 0.0);
  vec4 x5 = vec4(O2W[2].xyz * _SourceDiameter, 0.0);
  vec4 x3 = vec4(x4.y, O2W[1].x, x5.x, O2W[3].x);
  vec3 src;
  src.x = dot(x3, x1);
  vec4 x6 = vec4(x4.z, O2W[1].y, x5.y, O2W[3].y);
  src.y = dot(x6, x1);
  vec3 x6b = x4.yzx * x1.xxx - O2W[1].xyz;
  vec3 x5b = x5.xyz * x1.zzz + x6b;     // u_xlat5.xyw
  vec4 x4b = vec4(x4.x, O2W[1].z, x5.z, O2W[3].z);
  src.z = dot(x4b, x1);
  x7 = x7 - src;
  vec3 wpos = x0 * x7 + src;
  gl_Position = projectionMatrix * viewMatrix * (S * vec4(wpos, 1.0));
  vT0.xy = uv * _BaseMap_ST.xy + _BaseMap_ST.zw;
  vT0.z = 1.0;
  float x21 = clamp(-P.y, 0.0, 1.0);
  vT0.w = 1.0 - x21;
  x21 = min(x21 + x21, 1.0);
  vec3 o = x5b.y * W2O[1].xyz;
  o = W2O[0].xyz * x5b.x + o;
  o = W2O[2].xyz * x5b.z + o;
  vec3 x1v = -vec3(x1.x, 0.0, x1.z) + o;
  x1v = normalize(x1v);
  float d = dot(x2, x1v);
  x1v = normalize(x1v * d + x2);
  vec3 nw = vec3(dot(x1v, W2O[0].xyz), dot(x1v, W2O[1].xyz), dot(x1v, W2O[2].xyz));
  nw = nw * inversesqrt(max(dot(nw, nw), 1.17549435e-38));
  nw = normalize(nw);
  vec3 v = normalize(cam - wpos);
  float f = 1.0 - abs(dot(v, nw));
  f = exp2(log2(f) * _FresnelPower);
  vT1.xyz = wpos;
  vT1.w = x21 * (1.0 - f) + f;
}`;

const BEAM_FRAG = /* glsl */ `
uniform sampler2D _BaseMap;
uniform sampler2D _AddMap;
uniform vec4 _AddMap_ST;
uniform vec4 _AddMapScroll;
uniform vec4 _BaseColor;
uniform float _BaseMapFactor;
uniform float _Zoom;
uniform float _ExponentialAttenuation;
uniform float _RangeAttenPower;
uniform float _ZoomAttenPower;
uniform float _RootBoostRange;
uniform float _RootBoostAttenPower;
uniform float _RootBoostPower;
uniform float uTime;
uniform float global_BeamIntensity;
varying vec4 vT0;
varying vec4 vT1;
void main() {
  // BeamCylinder fragment program
  float x0 = clamp(1.0 - _RootBoostRange, 0.0, 1.0);
  float x4 = 1.0 - x0;
  x0 = -x0 + vT0.w;
  x4 = 1.0 / x4;
  x0 = clamp(x4 * x0, 0.0, 1.0);
  x4 = x0 * -2.0 + 3.0;
  x0 = x0 * x0 * x4;
  x0 = exp2(log2(x0) * _RootBoostAttenPower) * _RootBoostPower;
  x4 = (1.0 - vT1.w) * vT0.z;
  x0 = x4 * x0;
  vec2 x8 = _AddMapScroll.xy * uTime + vT1.xy;
  x8 = x8 * _AddMap_ST.xy + _AddMap_ST.zw;
  vec4 t1 = texture2D(_AddMap, vec2(x8.x, 1.0 - x8.y)) + texture2D(_BaseMap, vT0.xy);
  float f = max(global_BeamIntensity * _BaseMapFactor + _BaseMapFactor, 0.0);
  vec3 c2 = f * t1.xyz;
  vec4 bc = max(_BaseColor, vec4(0.01));
  vec3 col = c2 * bc.xyz + vec3(x0);
  float a2 = t1.w * bc.w;
  x4 = x4 * a2;
  vec2 x2 = -vT0.ww + vec2(1.0, 0.99989998);
  float x6 = ceil(x2.y);
  x6 = x6 * -2.0 + 3.0;
  float x10 = clamp(vT0.w * 10.0, 0.0, 1.0);
  float x2y = x6 * x10;
  x10 = _Zoom * 0.03 + 1.0;
  float x14 = log2(x10);
  float x2x = x2.x * x10 + 0.1;
  x10 = exp2(x14 * _ZoomAttenPower);
  float x2z = 1.0 / x10;
  x2x = x2x * x2y;
  x2y = x2z * x2y;
  x2x = x2y / x2x;
  x10 = exp2(log2(vT0.w) * _RangeAttenPower);
  x6 = x2y * x10 - x2x;
  x2x = _ExponentialAttenuation * x6 + x2x;
  x4 = x4 * x2x;
  gl_FragColor = vec4(clamp(vec3(x4) * col, 0.0, 1.0), clamp(x4, 0.0, 1.0));
}`;

const DECAL_VERT = /* glsl */ `
varying vec3 vViewPos;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vViewPos = mv.xyz;
  gl_Position = projectionMatrix * mv;
}`;

const DECAL_FRAG = /* glsl */ `
${UNITY_SPACE}
#include <packing>
uniform sampler2D uDepth;
uniform vec4 uViewport;   // x, y, width, height in drawing-buffer pixels
uniform vec2 uNearFar;
uniform mat4 uInvView;
uniform mat4 uWorldToObject;
uniform sampler2D _MainTex;
uniform vec4 _MainTex_ST;
uniform float _BaseMapFactor;
uniform float _BaseScroll;
uniform float _SourceDiameter;
uniform float _GoboMin;
uniform float _GoboMax;
uniform float _LightRange;
uniform float _NearAtten;
uniform vec4 _Color;
uniform vec2 _AlphaRemap;
uniform float _MulAlphaToRGB;
uniform float _AlphaCoefficient;
uniform float _SrcBlend;
uniform float _DstBlend;
uniform float global_GoboIntensity;
#ifdef MIRROR_BALL
uniform sampler2D uOccDepth;
uniform float uStrobe;
#endif
varying vec3 vViewPos;
void main() {
  // BeamDecal fragment program (the _IS_ANDROID variant: Fixture.UpdateDefaultOnlyValues, 0x4FAF3CC,
  // enables that keyword in this client). The scene position comes from the depth buffer as the game
  // reconstructs it from _LowResolutionDepthTex, then goes to Unity object space.
  // MIRROR_BALL: Inspix/InGame/Light/MirrorBallDecal's, the same program but for the strobe its vertex stage
  // passes (TEXCOORD0.z = uStrobe), no _IS_ANDROID dimming, and the members in the depth (it draws on them).
  vec2 suv = (gl_FragCoord.xy - uViewport.xy) / uViewport.zw;
#ifdef MIRROR_BALL
  float depth = min(texture2D(uDepth, suv).x, texture2D(uOccDepth, suv).x);
#else
  float depth = texture2D(uDepth, suv).x;
#endif
  float viewZ = perspectiveDepthToViewZ(depth, uNearFar.x, uNearFar.y);
  vec3 sceneView = vViewPos * (viewZ / vViewPos.z);
  vec3 o3 = (uWorldToObject * (uInvView * vec4(sceneView, 1.0))).xyz;
  vec3 ou = vec3(-o3.x, o3.y, o3.z);
  float sn = sin(_BaseScroll), cs = cos(_BaseScroll);
  vec3 p = vec3(cs * ou.x - sn * ou.z, ou.y, sn * ou.x + cs * ou.z);
  float w = (1.0 - _SourceDiameter) * -p.y + _SourceDiameter;
  vec2 uv = p.xz / w + 0.5;
  uv = uv * _MainTex_ST.xy + _MainTex_ST.zw;
  vec4 tex = texture2D(_MainTex, vec2(uv.x, 1.0 - uv.y));
  vec3 inside = -abs(p + vec3(0.0, 0.5, 0.0)) + vec3(w * 0.5, 0.5, w * 0.5);
  if (inside.x < 0.0 || inside.y < 0.0 || inside.z < 0.0) discard;
  float dist = -p.y * (_GoboMax - _GoboMin) + _GoboMin;
  float lr2 = _LightRange * _LightRange;
  float near = _LightRange * _NearAtten;
  float atten = clamp((-dist * dist + lr2) / (-near * near + lr2), 0.0, 1.0);
  float a = clamp(tex.w * _AlphaRemap.x + _AlphaRemap.y, 0.0, 1.0) * _Color.w * _AlphaCoefficient;
  float k = (a - 1.0) * _MulAlphaToRGB + 1.0;
#ifdef MIRROR_BALL
  vec3 c = uStrobe * k * tex.xyz;
#else
  vec3 c = k * tex.xyz;
#endif
  // black texels: the game's normalize(0) is NaN, which its clamp turns into 0
  if (dot(c, c) <= 0.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, a); return; }
  vec3 s = 1.0 - c * inversesqrt(dot(c, c));
  vec3 inv = 1.0 - _Color.xyz;
  vec3 q = -s * inv + 1.0;
  vec3 lo = (-s * inv + 0.5) * 2.0 + _Color.xyz;
  vec3 hi = q * 2.0 + _Color.xyz - 1.0;
  vec3 ov = vec3(q.x > 0.5 ? hi.x : lo.x, q.y > 0.5 ? hi.y : lo.y, q.z > 0.5 ? hi.z : lo.z);
  float f = max(global_GoboIntensity * _BaseMapFactor + _BaseMapFactor, 0.0);
  vec3 rgb = clamp(atten * f * ov, 0.0, 1.0);
#ifndef MIRROR_BALL
  float both = (_SrcBlend >= 1.0 ? 1.0 : 0.0) * (_DstBlend >= 1.0 ? 1.0 : 0.0);
  rgb *= both * -0.100000024 + 1.0;
#endif
  gl_FragColor = vec4(rgb * k, a);
}`;

const DENSYOKU_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorld;
#if defined(BULB) || defined(GATHER)
varying vec3 vNormalV;
varying vec3 vViewPos;
#endif
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = vec3(-w.x, w.y, w.z); // Unity world space
  vUv = uv;
#if defined(BULB) || defined(GATHER)
  // view space: the facing term only needs the normal and the direction to the camera in one frame
  vNormalV = normalMatrix * normal;
  vViewPos = (viewMatrix * w).xyz;
#endif
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const DENSYOKU_FRAG = /* glsl */ `
uniform sampler2D _Texture2D;
uniform sampler2D uNoise;
uniform float _Intensity;
uniform vec4 _BaseColor;
uniform float uTime;
varying vec2 vUv;
varying vec3 vWorld;
#if defined(BULB) || defined(GATHER)
varying vec3 vNormalV;
varying vec3 vViewPos;
// 1 - (1 - saturate(dot(N, V)))^power, V towards the camera (its forward axis for an orthographic one). The powers
// are constants in the compiled programs (0.51, 0.15): the materials' _FresnelPower isn't in their cbuffer. The normal
// isn't flipped on back faces (the programs take no front-facing input), so a Cull Off bulb's back is unlit
float facing(float power) {
  vec3 v = isOrthographic ? vec3(0.0, 0.0, 1.0) : normalize(-vViewPos);
  return 1.0 - pow(1.0 - clamp(dot(normalize(vNormalV), v), 0.0, 1.0), power);
}
#endif
void main() {
  // The Shader Graphs' fragment programs, by version: RS_DensyokuLight_2508 (the default), SPHERE
  // RS_DensyokuSphereLight_2603, OBJECT RS_DensyokuLight_2510, BULB RS_DensyokuLight_2506, GATHER RS_DensyokuLight
  vec3 lin = _BaseColor.xyz;
  vec3 srgb = exp2(log2(abs(lin)) * 0.416666657) * 1.05499995 - 0.0549999997;
  srgb = vec3(lin.x <= 0.0031308 ? lin.x * 12.9232101 : srgb.x, lin.y <= 0.0031308 ? lin.y * 12.9232101 : srgb.y,
              lin.z <= 0.0031308 ? lin.z * 12.9232101 : srgb.z);
  float alpha = _BaseColor.w;
#if defined(BULB)
  // no texture: the facing term lights the bulb's middle, then a linear-light style mix by the dimmer
  vec3 a = srgb * facing(0.51) * _Intensity;
  // below 1/3 sRGB a channel goes negative, which the game's float target blends as is (it darkens what's behind)
  vec3 c = _BaseColor.w * (srgb * 3.0 + a - 1.0) + a;
#elif defined(GATHER)
  // a Gather Texture 2D node: the red of three texels around the uv (Unity rows, bottom-up) as r, g and b
  vec3 col = srgb * (facing(0.15) * _Intensity);
  vec2 size = vec2(textureSize(_Texture2D, 0));
  vec2 st = vec2(vUv.x, 1.0 - vUv.y) * size;
  vec2 pb = (floor(st + vec2(0.5, -0.5)) + 0.5) / size;
  vec4 prg = (floor(st.xyxy + vec4(-0.5, 0.5, 0.5, 0.5)) + 0.5) / size.xyxy;
  vec3 g = vec3(textureLod(_Texture2D, vec2(prg.x, 1.0 - prg.y), 0.0).x, textureLod(_Texture2D, vec2(prg.z, 1.0 - prg.w), 0.0).x,
                textureLod(_Texture2D, vec2(pb.x, 1.0 - pb.y), 0.0).x);
  vec3 c = col * g;
  alpha *= g.x;
#else
  vec3 c = srgb * texture2D(_Texture2D, vUv).xyz * _Intensity;
#endif
#if defined(SPHERE)
  c = c * _BaseColor.w * 0.7;
#elif defined(OBJECT)
  c = c * _BaseColor.w;
#elif !defined(BULB) && !defined(GATHER)
  vec3 x1 = -c * _BaseColor.w + 1.0;
  c = c * _BaseColor.w;
  x1 = x1 + x1;
  vec2 nuv = vWorld.xy * 0.2 + uTime * vec2(0.01, -0.03);
  vec3 n = texture2D(uNoise, vec2(nuv.x, 1.0 - nuv.y)).xyz;
  vec3 x4 = 1.0 - n;
  vec3 x3 = c * n;
  bvec3 lo = lessThanEqual(c, vec3(0.5));
  x3 = x3 + x3;
  x1 = -x1 * x4 + 1.0;
  vec3 hiMask = vec3(lo.x ? 0.0 : 1.0, lo.y ? 0.0 : 1.0, lo.z ? 0.0 : 1.0);
  vec3 loMask = vec3(lo.x ? 1.0 : 0.0, lo.y ? 1.0 : 0.0, lo.z ? 1.0 : 0.0);
  c = x3 * loMask + x1 * hiMask;
#endif
  gl_FragColor = vec4(c, alpha);
}`;

/**
 * Which of DENSYOKU_FRAG's programs a Densyoku material's Shader Graph compiles to (its define; null: 2508's). Each
 * version is its own program (5.1.0 bundles): 2508 overlays a scrolling noise texture, 2603's sphere and 2510's
 * objects are texture × colour × dimmer (the sphere × 0.7), 2506's bulbs have no texture (a facing term), and the
 * first version (hall 26) gathers three texels of its texture.
 */
function densyokuProgram(shader: string | undefined): "SPHERE" | "OBJECT" | "BULB" | "GATHER" | null {
  const name = (shader ?? "").replace(/^Shader Graphs\//, "");
  if (name.startsWith("RS_DensyokuSphereLight")) return "SPHERE";
  if (name === "RS_DensyokuLight_2510") return "OBJECT";
  if (name === "RS_DensyokuLight_2506") return "BULB";
  if (name === "RS_DensyokuLight") return "GATHER";
  return null;
}

// The moving heads' lens flares: Inspix.MimicLensFlareByBeamCylinder instantiates the MelpotLensFlare prefab
// (APK resources.assets #15113: a Quad with LensFlareMaterial, shader Unlit/LensFlareShader #931) under each head's
// LensFlareSetting and drives it from the beam's colour. The shader (GLSL in the APK), here in three's terms: a
// camera-facing quad at the light sized by the quad's world scale; colour = _BaseColor (the beam's colour, alpha =
// dim, via Material.color: _BaseColor is [MainColor]) × _BaseColorRGBIntensity × alpha × the fraction of 9×9 depth
// samples within _LightSourceViewSpaceRadius of the light that it's in front of (+0.3 m, off-screen ones skipped)
// × a fade-in by distance; the fragment adds clamp(texture - _RemoveTextureArtifact) × colour (alpha 0). Material
// values from LensFlareMaterial. The game draws it with the beams in LowResolutionTransparent (half resolution,
// then screen-blended onto the frame, Unlit/One_OneMinusSrcColor): here straight onto the frame with that blend,
// clamped as an 8-bit buffer would.
const FLARE = { intensity: 3.35, radius: 0.115, zBias: 0, fadeStart: 0.05, fadeEnd: 0.1, artifact: 0.028 };

const FLARE_VERT = /* glsl */ `
uniform vec4 _BaseColor;
uniform float uIntensity;
uniform float uRadius;
uniform float uZBias;
uniform vec2 uFade;
uniform sampler2D uDepth;
uniform sampler2D uOccDepth;
uniform vec2 uNearFar;
uniform float uHasDepth;
varying vec2 vUv;
varying vec3 vColor;
float eyeDepth(vec2 uv) {
  float z = min(texture2D(uDepth, uv).x, texture2D(uOccDepth, uv).x) * 2.0 - 1.0; // _CameraDepthTexture
  return 2.0 * uNearFar.x * uNearFar.y / (uNearFar.y + uNearFar.x - z * (uNearFar.y - uNearFar.x));
}
void main() {
  vUv = vec2(uv.x, 1.0 - uv.y); // flipY-false texture, Unity's v
  vec3 v = (viewMatrix * vec4(modelMatrix[3].xyz, 1.0)).xyz; // the light in view space
  vec2 size = vec2(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz));
  gl_Position = projectionMatrix * vec4(v + vec3(position.xy * size, 0.0), 1.0);
  float lightDepth = -v.z + uZBias; // _DepthOcclusionTestZBias; the shader adds its own 0.3 to the scene depth
  float seen = 0.0;
  float stepSize = uRadius / 9.0;
  for (int i = -4; i <= 4; i++) {
    for (int j = -4; j <= 4; j++) {
      vec4 p = projectionMatrix * vec4(v.xy + vec2(float(i), float(j)) * stepSize, v.z, 1.0);
      vec2 suv = p.xy / p.w * 0.5 + 0.5;
      if (suv.x < 0.0 || suv.y < 0.0 || suv.x > 1.0 || suv.y > 1.0) continue;
      seen += (uHasDepth < 0.5 || lightDepth < eyeDepth(suv) + 0.3) ? 1.0 : 0.0;
    }
  }
  float t = clamp((-v.z - uFade.x) / (uFade.y - uFade.x), 0.0, 1.0);
  float vis = seen / 81.0 * t * t * (3.0 - 2.0 * t);
  vColor = _BaseColor.rgb * uIntensity * _BaseColor.a * vis;
  if (vis < 1.0 / 81.0) gl_Position = vec4(0.0);
}`;

const FLARE_FRAG = /* glsl */ `
uniform sampler2D _BaseMap;
uniform float uArtifact;
varying vec2 vUv;
varying vec3 vColor;
void main() {
  vec3 t = clamp(texture2D(_BaseMap, vUv).rgb - uArtifact, 0.0, 1.0);
  gl_FragColor = vec4(clamp(t * vColor, 0.0, 1.0), 0.0);
}`;

const FLARE_QUAD = new THREE.PlaneGeometry(1, 1); // Unity's Quad: ±0.5 in x, y

// The lasers (Noriben/noribenLaserLightSc, 24 on the hall stages): a fan of `_Beams` beams drawn by the
// fragment program across a 50 m quad (LaserLightQuad, u across the fan, Unity's v = 1 at the head), its spread
// from the cue's zoom (`_Zoom` × `_ZoomRate`), its colour and brightness from `_BaseColor` (alpha = the dimmer),
// flickering and chasing by `_Time`, with a 3D noise (`_Volume`, Laser3Dtex2510) over it. The FixturePropertySetter
// drives it like a beam cone: the same material properties, the renderer on above minimumDim. The program is the
// shader's Metal one converted line by line (Blend One One, ZTest LEqual, ZWrite Off, Cull Off; queue Transparent).
const LASER_VERT = /* glsl */ `
uniform vec4 _Time;
uniform float _ConeLength;
uniform float _ConeWidth;
uniform float _ConeWidthAnim;
uniform float _ConeWidthSpeed;
varying vec2 vUv;
varying vec3 vWorld;
void main() {
  vec2 uvU = vec2(uv.x, 1.0 - uv.y); // glTF's v is flipped from Unity's
  vUv = uvU;
  float anim = (sin(_Time.y * _ConeWidthSpeed) + 1.0) * _ConeWidthAnim;
  float w = (1.1 - anim * 0.5) * ((1.0 - uvU.y) * _ConeWidth * 100.0);
  vec2 xz = normal.xz * w + position.xz;
  vec4 p = modelMatrix * vec4(xz.x, position.y * _ConeLength, xz.y, 1.0);
  vWorld = vec3(-p.x, p.y, p.z); // Unity's world (the noise's coordinates)
  gl_Position = projectionMatrix * viewMatrix * p;
}`;

const LASER_FRAG = /* glsl */ `
precision highp sampler3D;
#define fma(a, b, c) ((a) * (b) + (c))
uniform vec4 _Time;
uniform float _Brightness;
uniform float _Scroll;
uniform float _Beams;
uniform float _Triangle;
uniform float _Zoom;
uniform float _ZoomRate;
uniform float _Noise;
uniform float _Flash;
uniform float _Contrast;
uniform float _rootIntensity;
uniform float _Transparency;
uniform float _ChaseSpeed;
uniform float _ChaseWidth;
uniform vec4 _BaseColor;
uniform float _ColorSpeed;
uniform float _HueRotation;
uniform float _Soft;
uniform float _ChaseToggle;
uniform float _SwingSpeed;
uniform float _SwingWidth;
uniform vec4 _NoiseScroll;
uniform float _NoiseSize;
uniform float _NoiseSize2;
uniform float _NoisePower;
uniform float _NoisePower2;
uniform float _StrobeSwitch;
uniform float _BrightnessClamp;
uniform sampler3D _Volume;
varying vec2 vUv;
varying vec3 vWorld;
void main() {
  vec4 u_xlat0;
  vec4 u_xlat1;
  bool u_xlatb1;
  vec4 u_xlat2;
  vec4 u_xlat3;
  vec3 u_xlat16_3;
  vec4 u_xlat4;
  vec3 u_xlat16_4;
  vec4 u_xlat5;
  vec3 u_xlat6;
  vec3 u_xlat7;
  vec2 u_xlat8;
  float u_xlat9;
  vec2 u_xlat12;
  bool u_xlatb12;
  float u_xlat13;
  float u_xlat14;
  float u_xlat18;
  float u_xlat19;
  float u_xlat20;
  u_xlat0.xy = _Time.yy * vec2(100.0, 32.0);
  u_xlat12.x = floor(u_xlat0.y);
  u_xlat12.y = u_xlat12.x + 1.0;
  u_xlat12.xy = sin(u_xlat12.xy);
  u_xlat0.zw = u_xlat12.xy * vec2(100000.0, 100000.0);
  u_xlat6.xyz = fract(u_xlat0.yzw);
  u_xlat18 = (-u_xlat6.y) + u_xlat6.z;
  u_xlat1.x = fma(u_xlat6.x, -2.0, 3.0);
  u_xlat6.x = u_xlat6.x * u_xlat6.x;
  u_xlat6.x = u_xlat6.x * u_xlat1.x;
  u_xlat6.x = fma(u_xlat6.x, u_xlat18, u_xlat6.y);
  u_xlat6.x = u_xlat6.x + -1.0;
  u_xlat6.x = fma(_Flash, u_xlat6.x, 1.0);
  u_xlat12.x = _Time.y * _SwingSpeed;
  u_xlat12.x = u_xlat12.x / _SwingWidth;
  u_xlat12.x = sin(u_xlat12.x);
  u_xlat12.x = u_xlat12.x * _SwingWidth;
  u_xlat18 = fma(_Triangle, (-u_xlat12.x), u_xlat12.x);
  u_xlat1.xy = (-vUv.yy) + vec2(1.0, 1.00000095);
  u_xlat2 = vUv.yxyy + vec4(-0.400000006, -0.5, -0.5, -0.999499977);
  u_xlat13 = u_xlat2.y + u_xlat2.y;
  u_xlat7.x = u_xlat13 / u_xlat1.y;
  u_xlat1.xz = vec2(0.200000003, 0.00999999978) / u_xlat1.xx;
  u_xlat19 = fma(u_xlat2.y, 2.0, (-u_xlat7.x));
  u_xlat7.x = fma(_Triangle, u_xlat19, u_xlat7.x);
  u_xlat18 = u_xlat18 + u_xlat7.x;
  u_xlat7.x = fma(_Time.y, _Scroll, u_xlat18);
  u_xlat12.x = fma(_Triangle, u_xlat12.x, u_xlat7.x);
  u_xlat0.x = fma(u_xlat12.x, 12.0, u_xlat0.x);
  u_xlat12.x = u_xlat12.x * _Beams;
  u_xlat0.z = fract(u_xlat12.x);
  u_xlat0.x = floor(u_xlat0.x);
  u_xlat3.x = fma(_Time.x, 12.0, u_xlat0.x);
  u_xlat3.z = floor(vUv.y);
  u_xlat7.xz = u_xlat3.xz * vec2(0.00999999978, 0.00999999978);
  u_xlat0.x = dot(u_xlat7.xz, vec2(12.9898005, 78.2330017));
  u_xlat0.x = sin(u_xlat0.x);
  u_xlat0.x = u_xlat0.x * 43758.5469;
  u_xlat0.x = fract(u_xlat0.x);
  u_xlat0.xz = u_xlat0.xz + vec2(-1.0, -0.5);
  u_xlat0.x = fma(_StrobeSwitch, u_xlat0.x, 1.0);
  u_xlat0.x = u_xlat0.x * u_xlat6.x;
  u_xlat6.x = log2(vUv.y);
  u_xlat7.xz = u_xlat6.xx * vec2(2.20000005, 12.1000004);
  u_xlat7.xz = exp2(u_xlat7.xz);
  u_xlat6.x = u_xlat7.z * _rootIntensity;
  u_xlat7.x = fma(_Transparency, (-u_xlat7.x), u_xlat7.x);
  u_xlat6.x = u_xlat6.x * 3.0;
  u_xlat19 = _Beams * _BaseColor.w;
  u_xlat19 = u_xlat19 * 0.100000001;
  u_xlat12.x = u_xlat19 / abs(u_xlat0.z);
  u_xlat0.x = fma(u_xlat12.x, u_xlat0.x, u_xlat6.x);
  u_xlat0.x = u_xlat1.x * u_xlat0.x;
  u_xlat6.x = max(u_xlat1.z, 0.0);
  u_xlat6.x = min(u_xlat6.x, 10000.0);
  u_xlat6.x = log2(u_xlat6.x);
  u_xlat6.x = u_xlat6.x * 2.20000005;
  u_xlat6.x = exp2(u_xlat6.x);
  u_xlat12.x = max(_Soft, 0.0);
  u_xlat0.x = min(u_xlat0.x, u_xlat12.x);
  u_xlat12.x = _Time.y * _ColorSpeed;
  u_xlat1.x = fma(_Triangle, 2.14159274, 1.0);
  u_xlat12.x = fma(u_xlat18, u_xlat1.x, u_xlat12.x);
  u_xlat12.x = sin(u_xlat12.x);
  u_xlat12.x = u_xlat12.x + 1.0;
  u_xlat12.x = u_xlat12.x * 0.5;
  u_xlat3.xyw = u_xlat12.xxx * _BaseColor.yzx;
  u_xlatb1 = u_xlat3.x>=u_xlat3.y;
  u_xlat1.x = u_xlatb1 ? 1.0 : float(0.0);
  u_xlat4.xy = u_xlat3.yx;
  u_xlat5.xy = fma(_BaseColor.yz, u_xlat12.xx, (-u_xlat4.xy));
  u_xlat4.z = float(-1.0);
  u_xlat4.w = float(0.666666687);
  u_xlat5.z = float(1.0);
  u_xlat5.w = float(-1.0);
  u_xlat4 = fma(u_xlat1.xxxx, u_xlat5, u_xlat4);
  u_xlatb12 = u_xlat3.w>=u_xlat4.x;
  u_xlat12.x = u_xlatb12 ? 1.0 : float(0.0);
  u_xlat3.xyz = u_xlat4.xyw;
  u_xlat4.xyw = u_xlat3.wyx;
  u_xlat4 = (-u_xlat3) + u_xlat4;
  u_xlat3 = fma(u_xlat12.xxxx, u_xlat4, u_xlat3);
  u_xlat12.x = min(u_xlat3.y, u_xlat3.w);
  u_xlat12.x = (-u_xlat12.x) + u_xlat3.x;
  u_xlat1.x = fma(u_xlat12.x, 6.0, 1.00000001e-10);
  u_xlat13 = (-u_xlat3.y) + u_xlat3.w;
  u_xlat1.x = u_xlat13 / u_xlat1.x;
  u_xlat1.x = u_xlat1.x + u_xlat3.z;
  u_xlat1.x = fma(_Time.x, _HueRotation, abs(u_xlat1.x));
  u_xlat1.xzw = u_xlat1.xxx + vec3(1.0, 0.666666687, 0.333333343);
  u_xlat1.xzw = fract(u_xlat1.xzw);
  u_xlat1.xzw = fma(u_xlat1.xzw, vec3(6.0, 6.0, 6.0), vec3(-3.0, -3.0, -3.0));
  u_xlat1.xzw = abs(u_xlat1.xzw) + vec3(-1.0, -1.0, -1.0);
  u_xlat1.xzw = clamp(u_xlat1.xzw, 0.0, 1.0);
  u_xlat1.xzw = u_xlat1.xzw + vec3(-1.0, -1.0, -1.0);
  u_xlat9 = u_xlat3.x + 1.00000001e-10;
  u_xlat12.x = u_xlat12.x / u_xlat9;
  u_xlat1.xzw = fma(u_xlat12.xxx, u_xlat1.xzw, vec3(1.0, 1.0, 1.0));
  u_xlat1.xzw = u_xlat1.xzw * u_xlat3.xxx;
  u_xlat1.xzw = clamp(u_xlat1.xzw, 0.0, 1.0);
  u_xlat1.xzw = u_xlat0.xxx * u_xlat1.xzw;
  u_xlat0.x = _ZoomRate * _Zoom;
  u_xlat12.x = fma(u_xlat0.x, 0.0111111114, u_xlat18);
  u_xlat3.x = fma(u_xlat0.x, 0.0111111114, 0.0500000007);
  u_xlat3.x = fma(u_xlat0.x, 0.0111111114, (-u_xlat3.x));
  u_xlat3.x = float(1.0) / u_xlat3.x;
  u_xlat12.x = u_xlat12.x * u_xlat3.x;
  u_xlat12.x = clamp(u_xlat12.x, 0.0, 1.0);
  u_xlat3.x = fma(u_xlat12.x, -2.0, 3.0);
  u_xlat12.x = u_xlat12.x * u_xlat12.x;
  u_xlat12.x = u_xlat12.x * u_xlat3.x;
  u_xlat3.x = fma((-u_xlat0.x), 0.0111111114, u_xlat18);
  u_xlat0.x = u_xlat0.x * 0.0111111114;
  u_xlat0.x = u_xlat18 / u_xlat0.x;
  u_xlat0.x = fma(_Time.y, _ChaseSpeed, u_xlat0.x);
  u_xlat18 = u_xlat3.x * 20.0;
  u_xlat18 = clamp(u_xlat18, 0.0, 1.0);
  u_xlat3.x = fma(u_xlat18, -2.0, 3.0);
  u_xlat18 = u_xlat18 * u_xlat18;
  u_xlat12.x = fma(u_xlat3.x, u_xlat18, u_xlat12.x);
  u_xlat12.x = (-u_xlat12.x) + 1.0;
  u_xlat2.xw = u_xlat2.xw * vec2(2.00000024, 2222.14771);
  u_xlat2.xw = clamp(u_xlat2.xw, 0.0, 1.0);
  u_xlat18 = dot(u_xlat2.yz, u_xlat2.yz);
  u_xlat18 = sqrt(u_xlat18);
  u_xlat18 = u_xlat18 + -0.200000003;
  u_xlat18 = u_xlat18 * 3.33333325;
  u_xlat18 = clamp(u_xlat18, 0.0, 1.0);
  u_xlat8.xy = fma(u_xlat2.xw, vec2(-2.0, -2.0), vec2(3.0, 3.0));
  u_xlat2.xw = u_xlat2.xw * u_xlat2.xw;
  u_xlat2.xy = u_xlat2.xw * u_xlat8.xy;
  u_xlat14 = floor(_Triangle);
  u_xlat12.x = fma(u_xlat14, u_xlat2.y, u_xlat12.x);
  u_xlat8.x = u_xlat0.x + 3.14159274;
  u_xlat0.x = sin(u_xlat0.x);
  u_xlat0.x = u_xlat0.x + 1.0;
  u_xlat0.x = fma(u_xlat0.x, 0.5, (-_ChaseWidth));
  u_xlat8.x = sin(u_xlat8.x);
  u_xlat8.x = u_xlat8.x + 1.0;
  u_xlat8.x = fma(u_xlat8.x, 0.5, (-_ChaseWidth));
  u_xlat20 = (-_ChaseWidth) + 0.75;
  u_xlat20 = abs(u_xlat20) + -0.25;
  u_xlat20 = abs(u_xlat20) + 0.0199999996;
  u_xlat20 = float(1.0) / u_xlat20;
  u_xlat8.x = u_xlat20 * u_xlat8.x;
  u_xlat8.x = clamp(u_xlat8.x, 0.0, 1.0);
  u_xlat0.x = u_xlat0.x * u_xlat20;
  u_xlat0.x = clamp(u_xlat0.x, 0.0, 1.0);
  u_xlat20 = fma(u_xlat8.x, -2.0, 3.0);
  u_xlat8.x = u_xlat8.x * u_xlat8.x;
  u_xlat8.x = u_xlat8.x * u_xlat20;
  u_xlat20 = fma(u_xlat0.x, -2.0, 3.0);
  u_xlat0.x = u_xlat0.x * u_xlat0.x;
  u_xlat0.x = fma(u_xlat20, u_xlat0.x, u_xlat8.x);
  u_xlat0.x = min(u_xlat0.x, 1.0);
  u_xlat0.x = fma(u_xlat12.x, u_xlat0.x, (-u_xlat12.x));
  u_xlat8.x = float(_ChaseToggle);
  u_xlat0.x = fma(u_xlat8.x, u_xlat0.x, u_xlat12.x);
  u_xlat1.xzw = fma(u_xlat1.xzw, u_xlat0.xxx, u_xlat6.xxx);
  u_xlat3.xyz = _Time.yyy * _NoiseScroll.xyz;
  u_xlat4.xyz = fma(vWorld.xyz, vec3(_NoiseSize2), u_xlat3.xyz);
  u_xlat3.xyz = fma(vWorld.xyz, vec3(_NoiseSize), u_xlat3.xyz);
  u_xlat16_3.xyz = texture(_Volume, u_xlat3.xyz).xyz;
  u_xlat16_4.xyz = texture(_Volume, u_xlat4.xyz).xyz;
  u_xlat5.xyz = log2(vec3(u_xlat16_4.xyz));
  u_xlat5.xyz = u_xlat5.xyz * vec3(4.0, 5.0, 5.0);
  u_xlat5.xyz = exp2(u_xlat5.xyz);
  u_xlat4.xyz = vec3(u_xlat16_4.xyz) * u_xlat5.xyz;
  u_xlat4.xyz = clamp(u_xlat4.xyz, 0.0, 1.0);
  u_xlat4.xyz = u_xlat4.xyz * vec3(_NoisePower2);
  u_xlat5.xyz = log2(vec3(u_xlat16_3.xyz));
  u_xlat5.xyz = u_xlat5.xyz * vec3(4.0, 5.0, 5.0);
  u_xlat5.xyz = exp2(u_xlat5.xyz);
  u_xlat3.xyz = vec3(u_xlat16_3.xyz) * u_xlat5.xyz;
  u_xlat3.xyz = clamp(u_xlat3.xyz, 0.0, 1.0);
  u_xlat3.xyz = fma(u_xlat3.xyz, vec3(_NoisePower), u_xlat4.xyz);
  u_xlat3.xyz = clamp(u_xlat3.xyz, 0.0, 1.0);
  u_xlat3.xyz = u_xlat3.xyz + vec3(-1.0, -1.0, -1.0);
  u_xlat3.xyz = fma(vec3(_Noise), u_xlat3.xyz, vec3(1.0, 1.0, 1.0));
  u_xlat1.xzw = u_xlat1.xzw * u_xlat3.xyz;
  u_xlat1.xzw = log2(u_xlat1.xzw);
  u_xlat1.xzw = u_xlat1.xzw * vec3(_Contrast);
  u_xlat1.xzw = exp2(u_xlat1.xzw);
  u_xlat1.xyz = u_xlat7.xxx * u_xlat1.xzw;
  u_xlat6.x = fma(u_xlat18, -2.0, 3.0);
  u_xlat12.x = u_xlat18 * u_xlat18;
  u_xlat6.x = fma((-u_xlat6.x), u_xlat12.x, u_xlat2.x);
  u_xlat6.x = u_xlat6.x + 1.0;
  u_xlat12.x = (-u_xlat6.x) + 1.0;
  u_xlat6.x = fma(_Triangle, u_xlat12.x, u_xlat6.x);
  u_xlat6.xyz = u_xlat6.xxx * u_xlat1.xyz;
  u_xlat1.x = (-u_xlat0.x) + 1.0;
  u_xlat0.x = fma(u_xlat14, u_xlat1.x, u_xlat0.x);
  u_xlat0.xyz = u_xlat0.xxx * u_xlat6.xyz;
  u_xlat0.xyz = u_xlat0.xyz * vec3(_Brightness);
  u_xlat0.xyz = max(u_xlat0.xyz, vec3(0.0, 0.0, 0.0));
  u_xlat0.xyz = min(u_xlat0.xyz, vec3(_BrightnessClamp));
  gl_FragColor.xyz = vec3(u_xlat0.xyz);
  gl_FragColor.w = float(1.0);
}`;
const LASER_FLOATS = ["_Brightness", "_Scroll", "_Beams", "_Triangle", "_ZoomRate", "_Noise", "_Flash", "_Contrast", "_rootIntensity",
  "_Transparency", "_ChaseSpeed", "_ChaseWidth", "_ColorSpeed", "_HueRotation", "_Soft", "_ChaseToggle", "_SwingSpeed", "_SwingWidth",
  "_NoiseSize", "_NoiseSize2", "_NoisePower", "_NoisePower2", "_StrobeSwitch", "_BrightnessClamp", "_ConeLength", "_ConeWidth",
  "_ConeWidthAnim", "_ConeWidthSpeed"];

// The moving heads' VolumetricLightBeam variant (Tech Salad's VLB 2.2.3, VolumetricLightBeamSD), which
// VolumetricLightBeamSwitchingTrack clips show instead of the BeamCylinder. Its shader is
// Hidden/VLB_SD_URP_Default (APK resources.assets #908), the single-pass variant with VLB_NOISE_3D,
// VLB_DEPTH_BLEND and VLB_ALPHA_AS_BLACK (the additive blending modes'), ported from its GLES3 program below.
// The mesh is VLB's shared cone (MeshGenerator.GenerateConeZ_Radii, 0x4E69048: radii 1, length 1, a cap,
// double-sided: the second copy reversed with uv.y = 1), drawn with Cull Front, so the first copy shows the
// cone's far wall from outside and every wall from inside (uv.y = 0: _AlphaInside) and the second its near
// wall (uv.y = 1: _AlphaOutside). VLBConfigOverride (resources.assets #100550): shared mesh 10 sides × 4
// segments, global noise scale 0.5 and velocity (0.07, -0.18, 0.05), Noise3D_64x64x64.
const VLB_CONFIG = { sides: 10, segments: 4, noiseScale: 0.5, noiseVelocity: [0.07, -0.18, 0.05] };
/** VlbFixturePropertySetter.BlendingMode_SrcFactor / _DstFactor by VLB BlendingMode (Additive, SoftAdditive,
 *  TraditionalTransparency). The setter only swaps these: the material keeps the VLB_ALPHA_AS_BLACK variant VLB
 *  made it with (the scene's beams are SoftAdditive), so TraditionalTransparency applies alpha twice there too. */
const VLB_BLEND: [THREE.BlendingSrcFactor, THREE.BlendingDstFactor][] = [
  [THREE.OneFactor, THREE.OneFactor],
  [THREE.OneMinusDstColorFactor, THREE.OneFactor],
  [THREE.SrcAlphaFactor, THREE.OneMinusSrcAlphaFactor],
];
const VLB_EPS = 1e-4; // the minimum cone radius / apex offset VlbFixturePropertySetter.UpdateConeIfNeeded writes
const VLB_TMP = { camPos: new THREE.Vector3(), camFwd: new THREE.Vector3(), p: new THREE.Vector3(), f: new THREE.Vector3(), inv: new THREE.Matrix4() };

/** VLB's shared cone, built in Unity space (VLB's own winding) and converted to the viewer's. */
function vlbGeometry(sides: number, segments: number): THREE.BufferGeometry {
  const rings = segments + 2;
  const sideVerts = sides * rings;
  const total = sideVerts + sides + 1; // + the cap: its centre and a ring at the start radius
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let k = 0; k < total; k++) pos.push(0, 0, 0);
  for (let i = 0; i < sides; i++) {
    const a = (2 * Math.PI * i) / sides;
    for (let seg = 0; seg < rings; seg++) {
      const v = i + seg * sides;
      pos[v * 3] = Math.cos(a);
      pos[v * 3 + 1] = Math.sin(a);
      pos[v * 3 + 2] = seg / (rings - 1);
    }
    const c = sideVerts + 1 + i;
    pos[c * 3] = Math.cos(a);
    pos[c * 3 + 1] = Math.sin(a);
  }
  for (let k = 0; k < total; k++) uv.push(k < sideVerts ? 0 : 1, 0);
  for (let seg = 0; seg < rings - 1; seg++) {
    const o = seg * sides;
    for (let i = 0; i < sides; i++) {
      const ip1 = (i + 1) % sides;
      idx.push(o + i, o + ip1, o + i + sides, o + ip1 + sides, o + i + sides, o + ip1);
    }
  }
  for (let i = 0; i < sides - 1; i++) idx.push(sideVerts, sideVerts + i + 2, sideVerts + i + 1);
  idx.push(sideVerts, sideVerts + 1, sideVerts + sides);
  const n = idx.length;
  for (let k = 0; k < total; k++) {
    pos.push(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]);
    uv.push(uv[k * 2], 1);
  }
  for (let k = 0; k < n; k += 3) idx.push(idx[k] + total, idx[k + 2] + total, idx[k + 1] + total);
  // Unity -> viewer: x mirrored, and each triangle's order reversed with it (as the GLB exports do), so a face
  // that is front-facing in Unity stays front-facing here
  for (let k = 0; k < pos.length; k += 3) pos[k] = -pos[k];
  for (let k = 0; k < idx.length; k += 3) [idx[k + 1], idx[k + 2]] = [idx[k + 2], idx[k + 1]];
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

const VLB_VERT = /* glsl */ `
uniform vec4 _ColorFlat;
uniform float _AlphaInside;
uniform float _AlphaOutside;
uniform vec2 _ConeRadius;
uniform float _AttenuationLerpLinearQuad;
uniform vec3 _DistanceFallOff;
uniform float _GlareFrontal;
uniform float _DrawCap;
uniform vec4 _CameraParams;
uniform vec4 _NoiseVelocityAndScale;
uniform vec2 _NoiseParam;
uniform vec2 _TiltVector;
uniform float uTime;
uniform mat4 uWorldToObject;
varying vec3 vPosScaled;
varying vec4 vInsideFactor; // xyz: view-space position, w: the glare/inside blend
varying vec4 vCamScaled;    // xyz: camera in scaled object space, w: uv.y (outside face)
varying vec4 vColor;
varying vec4 vNoise;        // xyz: noise coordinates, w: attenuation
varying float vEyeDepth;
void main() {
  float maxR = max(_ConeRadius.x, _ConeRadius.y);
  vec2 r01 = _ConeRadius / maxR;
  float z2 = position.z * position.z;
  vec3 posOS = vec3(position.xy * mix(r01.x, r01.y, z2), z2);
  vec4 posWS = modelMatrix * vec4(posOS, 1.0);
  vec4 posVS = viewMatrix * posWS;
  gl_Position = projectionMatrix * posVS;
  vec3 scaleOS = vec3(maxR, maxR, _DistanceFallOff.z);
  vec3 posScaled = scaleOS * posOS;
  vPosScaled = posScaled;
  vEyeDepth = -posVS.z;
  float g = clamp(max(abs(posScaled.z), 0.001) / (_GlareFrontal * _DistanceFallOff.y + 0.001), 0.0, 1.0);
  g = 1.0 - g * g * (3.0 - 2.0 * g);
  g *= 1.0 - uv.y;
  float inside = clamp(_CameraParams.w, 0.0, 1.0);
  vInsideFactor = vec4(posVS.xyz, uv.x * (1.0 - inside * g) + g * inside);
  vec3 camScaled = scaleOS * (uWorldToObject * vec4(cameraPosition, 1.0)).xyz;
  vCamScaled = vec4(camScaled, uv.y);
  float alpha = mix(_AlphaInside, _AlphaOutside, uv.y);
  vColor = vec4(_ColorFlat.rgb * _ColorFlat.a * alpha, _ColorFlat.a);
  vec3 d = posScaled - camScaled;
  float facing = clamp((d.z * inversesqrt(dot(d, d)) - 1.0) * -0.5, 0.0, 1.0);
  facing = min(facing * facing * (3.0 - 2.0 * facing), 1.0);
  facing = uv.y * (1.0 - 2.0 * facing) + facing;
  float dist = posScaled.x * _TiltVector.x + abs(posScaled.z) + posScaled.y * _TiltVector.y;
  float t = clamp((dist - _DistanceFallOff.x) / (_DistanceFallOff.y - _DistanceFallOff.x), 0.0, 1.0);
  float tail = min((t - 1.0) * -5.00000048, 1.0);
  tail = min(tail * tail * (3.0 - 2.0 * tail), 1.0);
  float quad = 1.0 / (t * t * 25.0 + 1.0);
  float lin = 1.0 - t;
  lin = lin * lin * (3.0 - 2.0 * lin);
  float att = mix(lin, quad * tail, _AttenuationLerpLinearQuad) * (1.0 - uv.y * uv.x); // _FadeOutFactor 1
  vec3 noisePos = mix(posWS.xyz, posScaled, _NoiseParam.y) * vec3(-1.0, 1.0, 1.0); // Unity's x, as the noise drifts
  vNoise = vec4(noisePos * _NoiseVelocityAndScale.w + uTime * _NoiseVelocityAndScale.xyz,
                facing * att * (_DrawCap >= uv.x ? 1.0 : 0.0));
}`;

const VLB_FRAG = /* glsl */ `
precision highp sampler3D;
uniform vec2 _ConeSlopeCosSin;
uniform vec2 _ConeGeomProps;
uniform float _DistanceCamClipping;
uniform float _FresnelPow;
uniform float _GlareFrontal;
uniform float _GlareBehind;
uniform vec2 _NoiseParam;
uniform float _DepthBlendDistance;
uniform vec3 _LocalForwardDirection;
uniform sampler3D uNoise;
uniform sampler2D uDepth;
uniform sampler2D uOccDepth;
uniform vec4 uViewport;
uniform vec2 uNearFar;
uniform float uHasDepth;
varying vec3 vPosScaled;
varying vec4 vInsideFactor;
varying vec4 vCamScaled;
varying vec4 vColor;
varying vec4 vNoise;
varying float vEyeDepth;
void main() {
  vec3 apexDir = normalize(vec3(vPosScaled.xy, vPosScaled.z + _ConeGeomProps.x));
  vec3 viewDir = normalize(vPosScaled - vCamScaled.xyz);
  vec3 side = normalize(-dot(-viewDir, apexDir) * apexDir - viewDir);
  float sgn = vCamScaled.w * 2.0 - 1.0;
  vec3 normal = vec3(normalize(vPosScaled.xy) * _ConeSlopeCosSin.x * sgn, -sgn * _ConeSlopeCosSin.y);
  float a = dot(normal, side);
  float fwd = abs(dot(viewDir, _LocalForwardDirection));
  float f = clamp(fwd * (dot(normal, -viewDir) - a) + a, 0.0, 1.0);
  f = f * f * (3.0 - 2.0 * f);
  float valid = f > 0.0 ? 1.0 : 0.0;
  float glare = mix(_GlareFrontal, _GlareBehind, vCamScaled.w);
  float pw = fwd * (min((1.0 - glare) * 1.5, _FresnelPow) - _FresnelPow) + _FresnelPow;
  float fres = valid * exp2(log2(f) * pw);
  float inner = vInsideFactor.w * (1.001 - fres) + fres;
  float intensity = mix(inner, fres, vCamScaled.w);
  float n = texture(uNoise, vNoise.xyz).r;
  n = _NoiseParam.x * (n - 1.0) + 1.0;
  float boost = exp2(log2(abs(viewDir.z)) * 10.0);
  n = (boost * (1.0 - n) + n) * vNoise.w;
  // VLB_DEPTH_BLEND: soft where the beam meets the scene (_CameraDepthTexture: the receivers and the occluders)
  float blend = 1.0;
  if (uHasDepth > 0.5 && _DepthBlendDistance > 0.0) {
    vec2 suv = (gl_FragCoord.xy - uViewport.xy) / uViewport.zw;
    float z = min(texture2D(uDepth, suv).x, texture2D(uOccDepth, suv).x) * 2.0 - 1.0;
    float sceneDepth = 2.0 * uNearFar.x * uNearFar.y / (uNearFar.y + uNearFar.x - z * (uNearFar.y - uNearFar.x));
    float diff = max(sceneDepth - uNearFar.x, 0.0) - max(vEyeDepth - uNearFar.x, 0.0);
    float r = clamp(abs(vPosScaled.z) / _DepthBlendDistance, 0.0, 1.0);
    float q = clamp(diff / (_DepthBlendDistance * r), 0.0, 1.0);
    blend = min(r * 100.0, 1.0) * (q - 1.0) + 1.0;
  }
  float c = clamp((abs(vInsideFactor.z) - uNearFar.x) / _DistanceCamClipping, 0.0, 1.0);
  c = c * c * (3.0 - 2.0 * c);
  gl_FragColor = intensity * n * blend * c * vColor;
}`;

interface BoundFixture {
  fx: Fixture;
  pan?: { node: THREE.Object3D; axis: THREE.Vector3 };
  tilt?: { node: THREE.Object3D; axis: THREE.Vector3 };
  beamNode?: THREE.Object3D;
  goboNode?: THREE.Object3D;
  goboRest?: THREE.Vector3;
  beam?: { mesh: THREE.Mesh; mat: THREE.ShaderMaterial };
  gobo?: { mesh: THREE.Mesh; mat: THREE.ShaderMaterial };
  color?: { mesh: THREE.Mesh; mat: THREE.ShaderMaterial };
  /** the VolumetricLightBeam variant: its pose under the tilt transform, the cone (scaled per frame), and the
   *  default-beam meshes the switch hides */
  vlb?: { holder: THREE.Object3D; mesh: THREE.Mesh; mat: THREE.ShaderMaterial; hidden: THREE.Mesh[] };
  /** a laser fan (its LaserLightQuad), and its material's own floats (what a timeline's AnimationTrack overrides) */
  laser?: { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; floats: Record<string, number> };
  /** the lens flare, and MimicLensFlareByBeamCylinder's state (preAlphaVal, isFixedScale) */
  flare?: { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; pre: number; fixed: boolean; color: number[] };
}

const TMP_Q = new THREE.Quaternion();
const TMP_V = new THREE.Vector3();

/** AngleAxis in Unity space, written as the glTF-space local rotation (x, -y, -z, w). */
function setAngleAxis(node: THREE.Object3D, deg: number, axisU: THREE.Vector3) {
  TMP_Q.setFromAxisAngle(axisU, THREE.MathUtils.degToRad(deg));
  node.quaternion.set(TMP_Q.x, -TMP_Q.y, -TMP_Q.z, TMP_Q.w);
}

/** A timeline prop's MirrorBallDecal material (timeline-props.glb extras): its values, for adoptDecals. */
export interface MirrorBallDecalSource {
  name: string;
  floats: Record<string, number>;
  colors: Record<string, number[]>;
  /** _MainTex's scale and offset (Unity's tiling: the material's 3 × 3.5) */
  st?: number[];
}

/**
 * Inspix/InGame/Light/MirrorBallDecal (竜胆祭's mirror ball, 3d_timeline_0050092371): a projector box like the
 * pools' BeamDecal, its dot texture tiled over the box's cone cross-section, drawn by the "IgnoreStageDecal"
 * LowResolutionRenderFeature (APK resources.assets: LightMode MirrorBall, event 450 BeforeRenderingTransparents,
 * scale 0.5, stencil NotEqual 2, which nothing in the hall writes: the dots land on the members too). Blend
 * DstAlpha One into the game's B10G11R11 target, which has no alpha (DstAlpha reads 1): One One. The scene depth
 * and the view come from the DmxRenderer that adopts it (adoptDecals).
 */
export function createMirrorBallDecalMaterial(src: MirrorBallDecalSource, tex: THREE.Texture | null): THREE.ShaderMaterial {
  const f = src.floats, c = src.colors;
  const st = src.st ?? [1, 1, 0, 0];
  // the glTF texture (flipY false, rows top-down as UnityPy writes them) takes Unity's uv as (u, 1 - v), as sampled
  const mat = new THREE.ShaderMaterial({
    name: src.name,
    vertexShader: DECAL_VERT,
    fragmentShader: DECAL_FRAG,
    defines: { MIRROR_BALL: "" },
    uniforms: {
      uWorldToObject: { value: new THREE.Matrix4() },
      _MainTex: { value: tex },
      _MainTex_ST: { value: new THREE.Vector4(st[0], st[1], st[2], st[3]) },
      _BaseMapFactor: { value: f._BaseMapFactor ?? 1 },
      _BaseScroll: { value: 0 }, // the angle: _Time.y × _BaseScroll × -0.3 (the vertex program), per frame
      _SourceDiameter: { value: f._SourceDiameter ?? 0.2 },
      _GoboMin: { value: f._GoboMin ?? 0 },
      _GoboMax: { value: f._GoboMax ?? 17 },
      _LightRange: { value: f._LightRange ?? 17 },
      _NearAtten: { value: f._NearAtten ?? 0.4 },
      _Color: { value: new THREE.Vector4(...((c._Color ?? [1, 1, 1, 1]) as [number, number, number, number])) },
      _AlphaRemap: { value: new THREE.Vector2(...((c._AlphaRemap ?? [1, 0]).slice(0, 2) as [number, number])) },
      _MulAlphaToRGB: { value: f._MulAlphaToRGB ?? 1 },
      _AlphaCoefficient: { value: f._AlphaCoefficient ?? 1 },
      _SrcBlend: { value: f._SrcBlend ?? 1 },
      _DstBlend: { value: f._DstBlend ?? 1 },
      uStrobe: { value: 1 },
      // shared with the DmxRenderer once adopted
      global_GoboIntensity: { value: 0 },
      uDepth: { value: null },
      uOccDepth: { value: null },
      uViewport: { value: new THREE.Vector4(0, 0, 1, 1) },
      uNearFar: { value: new THREE.Vector2(0.05, 200) },
      uInvView: { value: new THREE.Matrix4() },
    },
    transparent: true,
    depthWrite: false,
    depthTest: false, // ZTest Off
    side: THREE.DoubleSide, // Cull Off
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
  });
  mat.userData.mirrorBallDecal = { baseScroll: f._BaseScroll ?? 0, strobeSwitch: f._StrobeSwitch ?? 0, strobeSpeed: f._StrobeSpeed ?? 0 };
  return mat;
}

/** Whether an object and every ancestor are visible. */
function shown(o: THREE.Object3D | null): boolean {
  for (; o; o = o.parent) if (!o.visible) return false;
  return true;
}

export class DmxRenderer {
  /** Decals of other drawables (the mirror ball's dots, timeline props) that read this renderer's depth. */
  private adopted: THREE.Mesh[] = [];
  private bound: BoundFixture[] = [];
  private textures = new Map<string, THREE.Texture>();
  private loader = new THREE.TextureLoader();
  /** Uniforms every DMX material shares. */
  private shared = {
    uTime: { value: 0 },
    global_BeamIntensity: { value: 0 },
    global_GoboIntensity: { value: 0 },
    uDepth: { value: null as THREE.Texture | null },
    /** the occluders' depth (members, props, layer 25), the rest of _CameraDepthTexture for the flares and VLBs */
    uOccDepth: { value: null as THREE.Texture | null },
    uViewport: { value: new THREE.Vector4(0, 0, 1, 1) },
    uNearFar: { value: new THREE.Vector2(0.05, 200) },
    uInvView: { value: new THREE.Matrix4() },
    /** 1 when uDepth holds this frame's view (the flares' occlusion test; else they count as unoccluded) */
    uHasDepth: { value: 0 },
  };
  /** The pools' depth. */
  private depthTarget: THREE.WebGLRenderTarget | null = null;
  /** The occluders' depth (OCCLUDER_LAYER), redrawn every frame a flare or VLB shows: the members move. */
  private occTarget: THREE.WebGLRenderTarget | null = null;
  /** Depth-only stand-ins: one per side for the plain receivers, one per alpha-tested material. */
  private depthMaterials = new Map<THREE.Material, THREE.Material>();
  private sideDepth = [THREE.FrontSide, THREE.DoubleSide, THREE.BackSide].map(
    (side) => new THREE.MeshBasicMaterial({ colorWrite: false, side }),
  );
  /** Alpha-tested receivers (their materials are swapped for depth ones during the pass). */
  private alphaReceivers: THREE.Mesh[] = [];
  /** The alpha-tested receivers each batch took over (replaceReceivers), given back when it's undone. */
  private batchedAlpha = new Map<THREE.Mesh, THREE.Mesh[]>();
  /** Camera and size the depth was drawn with: the receivers never move, so it is redrawn only when the
   *  view changes (null: redraw). */
  private depthKey: Float64Array | null = null;
  /** Unity's default for an unassigned _BaseMap/_MainTex: "white". */
  private white = (() => {
    const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    t.needsUpdate = true;
    return t;
  })();
  private hasDecals = false;
  /** Opaque venue meshes the pools may land on (everything opaque in the venue but layer 25). */
  private receivers = new Set<THREE.Object3D>();
  /** Fixtures drawn (beam cones, floor pools, coloured meshes) at the last update. */
  stats = { beams: 0, pools: 0, colors: 0, flares: 0, vlbs: 0, lasers: 0 };
  /** Depth passes drawn so far (they're redrawn only when a view's camera or size changes). */
  depthPasses = 0;
  /** The venue's nodes by Transform path id, and the world poses nodePose has read. */
  private byPid = new Map<number, THREE.Object3D>();
  private nodePoses = new Map<number, { pos: [number, number, number]; rot: [number, number, number, number] } | null>();

  /** `onLoad` is called as each gobo/texture finishes loading, so a paused viewer redraws with it. */
  constructor(
    private engine: DmxEngine,
    venue: THREE.Object3D,
    private textureBase: string,
    private onLoad?: () => void,
  ) {
    const byPid = this.byPid;
    venue.traverse((o) => {
      if (typeof o.userData.pid === "number") byPid.set(o.userData.pid, o);
    });
    for (const fx of engine.fixtures.values()) {
      const j = fx.j;
      const b: BoundFixture = { fx };
      const node = (pid?: number) => (pid === undefined ? undefined : byPid.get(pid));
      const mesh = (pid?: number) => {
        const o = node(pid);
        return o && (o as THREE.Mesh).isMesh ? (o as THREE.Mesh) : undefined;
      };
      for (const key of ["pan", "tilt"] as const) {
        const e = j[key];
        const n = node(e?.[0]);
        if (e && n) b[key] = { node: n, axis: new THREE.Vector3(e[1][0], e[1][1], e[1][2]).normalize() };
      }
      b.beamNode = node(j.beam);
      b.goboNode = node(j.gobo);
      if (b.goboNode) b.goboRest = b.goboNode.position.clone();
      if (j.kind === "beam") {
        const bm = mesh(j.beamRenderer);
        if (bm && j.beamMaterial) b.beam = { mesh: bm, mat: this.beamMaterial(j, j.beamMaterial) };
        const gm = mesh(j.goboRenderer);
        if (gm && j.goboMaterial) {
          b.gobo = { mesh: gm, mat: this.decalMaterial(j.goboMaterial) };
          this.hasDecals = true;
        }
      } else if (j.kind === "color") {
        const cm = mesh(j.beamRenderer);
        if (cm && j.beamMaterial) b.color = { mesh: cm, mat: this.densyokuMaterial(j.beamMaterial) };
      } else if (j.kind === "laser") {
        const lm = mesh(j.beamRenderer);
        if (lm && j.beamMaterial) {
          const mat = this.laserMaterial(j.beamMaterial);
          b.laser = { mesh: lm, mat, floats: Object.fromEntries(LASER_FLOATS.map((k) => [k, mat.uniforms[k].value as number])) };
        }
      }
      const lf = j.flare && j.kind === "beam" ? node(j.flare.node) : undefined;
      if (lf && j.flare) {
        const mat = this.flareMaterial(j.flare.tex);
        const mesh = new THREE.Mesh(FLARE_QUAD, mat);
        mesh.position.set(-j.flare.offset[0], j.flare.offset[1], j.flare.offset[2]); // lensFlarePosition, glTF side
        mesh.scale.setScalar(j.flare.scaleOffset * j.flare.minLimit);
        mesh.renderOrder = 6000; // LowResolutionTransparent comes after the transparent pass (the particles too)
        lf.add(mesh);
        b.flare = { mesh, mat, pre: 0, fixed: false, color: [-1, -1, -1, -1] };
      }
      const vp = j.vlbBeam && j.kind === "beam" ? node(j.vlbBeam.parent) : undefined;
      if (vp && j.vlbBeam) {
        const holder = new THREE.Object3D();
        holder.matrixAutoUpdate = false;
        holder.matrix.fromArray(j.vlbBeam.matrix);
        vp.add(holder);
        const mat = this.vlbMaterial(j.vlbBeam);
        const mesh = new THREE.Mesh((this.vlbGeom ??= vlbGeometry(VLB_CONFIG.sides, VLB_CONFIG.segments)), mat);
        mesh.renderOrder = 1; // VLBConfigOverride's render queue 3000: with the transparents
        holder.add(mesh);
        const hideNode = j.vlbBeam.hide !== null ? node(j.vlbBeam.hide) : undefined;
        const under = (m?: THREE.Mesh) => {
          for (let o: THREE.Object3D | null = m ?? null; o; o = o.parent) if (o === hideNode) return true;
          return false;
        };
        const hidden = [b.beam?.mesh, b.gobo?.mesh].filter((m): m is THREE.Mesh => !!m && under(m));
        b.vlb = { holder, mesh, mat, hidden };
      }
      for (const part of [b.beam, b.gobo, b.color, b.flare, b.vlb, b.laser]) {
        if (!part) continue;
        part.mesh.material = part.mat;
        part.mesh.visible = false;
        part.mesh.layers.set(DMX_LAYER);
        part.mesh.frustumCulled = false; // the shaders move vertices outside the mesh's bounds
      }
      if (b.pan || b.tilt || b.beam || b.gobo || b.color || b.laser) this.bound.push(b);
    }
    // Draw order for the pools: venue receivers (renderOrder -2), pools (-1, opaque queue), then
    // members and layer-25 renderers (0), which cover the pools like the game's stencil does.
    const ignorePids = new Set(engine.data.ignoreDecal?.pids ?? []);
    const ignorePaths = new Set(engine.data.ignoreDecal?.paths ?? []);
    const ignored = new Set<THREE.Object3D>();
    venue.traverse((o) => {
      if (ignorePids.has(o.userData.pid) || ignorePaths.has(o.userData.renderer)) {
        ignored.add(o);
        for (const c of o.children) if (c.userData.pid === undefined) ignored.add(c); // primitives of a multi-material mesh
      }
    });
    // the heads' bodies under their pan / tilt transforms (RS_Fixture2504) move with the cues, and the receivers'
    // depth is drawn again only when the view changes: drawn with the occluders (every frame) instead, so pools,
    // flares and VLBs never meet a body where it was. Pools then don't land on a moving head's own body.
    const turning = new Set<THREE.Object3D>();
    for (const b of this.bound) for (const t of [b.pan?.node, b.tilt?.node]) if (t) turning.add(t);
    const moves = (o: THREE.Object3D) => { for (let x: THREE.Object3D | null = o; x; x = x.parent) if (turning.has(x)) return true; return false; };
    venue.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || o.layers.isEnabled(DMX_LAYER)) return;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      if (mats.some((x) => x.transparent || !x.visible)) return;
      if (ignored.has(o) || moves(o)) {
        o.layers.enable(OCCLUDER_LAYER); // no pools on it, but it's in the camera's depth
        return;
      }
      m.renderOrder = -2;
      this.receivers.add(o);
      if (mats.some((x) => this.alphaTested(x))) {
        o.layers.enable(RECEIVER_LAYERS.alpha);
        this.alphaReceivers.push(m);
      } else {
        const side = mats[0].side;
        o.layers.enable(side === THREE.DoubleSide ? RECEIVER_LAYERS.double : side === THREE.BackSide ? RECEIVER_LAYERS.back : RECEIVER_LAYERS.front);
      }
    });
    for (const b of this.bound) {
      if (!b.gobo) continue;
      const mat = b.gobo.mat;
      mat.transparent = false; // opaque queue: drawn after the receivers, before the members
      b.gobo.mesh.renderOrder = -1;
      // Only pixels whose scene surface lies in front of the volume's back faces can be inside it,
      // and the depth buffer holds just the receivers at this point: an exact early cull of the
      // volume's screen footprint (sky, far walls), which ZTest Off would shade in full.
      mat.depthTest = true;
      mat.depthFunc = THREE.GreaterEqualDepth;
    }
  }

  /**
   * A venue batch (venueBatch.ts) now draws these receivers. It carries their layers, so the plain
   * ones need nothing; alpha-tested ones swap the batch's material in the depth pass instead.
   */
  replaceReceivers(batch: THREE.Mesh, meshes: THREE.Mesh[]) {
    const gone = new Set(meshes);
    const taken = this.alphaReceivers.filter((m) => gone.has(m));
    this.alphaReceivers = this.alphaReceivers.filter((m) => !gone.has(m));
    if (taken.length) {
      this.alphaReceivers.push(batch);
      this.batchedAlpha.set(batch, taken);
    }
    this.depthKey = null; // redraw the depth with the batch
  }

  /** A batch is undone (venueBatch.ts unbatchVenue): the alpha-tested receivers it drew draw their own depth again. */
  restoreReceivers(batch: THREE.Mesh) {
    const taken = this.batchedAlpha.get(batch);
    if (taken) {
      this.alphaReceivers = this.alphaReceivers.filter((m) => m !== batch).concat(taken);
      this.batchedAlpha.delete(batch);
    }
    this.depthKey = null;
  }

  /** The venue's geometry changed under a still camera (venueSets.ts): redraw the depth the pools test. */
  venueChanged() {
    this.depthKey = null;
  }

  /** Meshes it draws, for the camera layer setup. */
  get layer() {
    return DMX_LAYER;
  }

  private texture(name: string | null | undefined): THREE.Texture | null {
    if (!name) return null;
    let t = this.textures.get(name);
    if (!t) {
      const file = this.engine.data.textures[name];
      if (!file) return null;
      t = this.loader.load(`${this.textureBase}/${file}`, () => this.onLoad?.());
      t.flipY = false; // sampled with glTF-convention (flipped) v, like the venue GLB's textures
      t.colorSpace = THREE.NoColorSpace; // gamma-space project: sampled as stored
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      this.textures.set(name, t);
    }
    return t;
  }

  private st(m: DmxMaterialJson, slot: string): THREE.Vector4 {
    const t = m.textures[slot];
    return t ? new THREE.Vector4(t[1], t[2], t[3], t[4]) : new THREE.Vector4(1, 1, 0, 0);
  }

  private vlbGeom: THREE.BufferGeometry | null = null;
  private disposed = false;
  private vlbNoise: THREE.Data3DTexture | null = null;

  /** VLB's 64³ noise (Noise3D_64x64x64: Repeat, bilinear), loaded with the first VLB beam. */
  private noiseTexture(): THREE.Data3DTexture {
    this.vlbNoise ??= this.load3d(this.engine.data.vlbNoise, [64, 64, 64], 1, false, THREE.RepeatWrapping, 255, "VLB noise");
    return this.vlbNoise;
  }

  /**
   * A bilinear 3D texture of 8-bit texels from the live's folder, `fill` until it's in. A one-channel file
   * becomes a red texture, or with `rgba` grey in RGBA (r = g = b, a = 255), as a shader reading .xyz needs.
   */
  private load3d(file: string | undefined, [w, h, d]: number[], channels: number, rgba: boolean, wrap: THREE.Wrapping,
    fill: number, label: string): THREE.Data3DTexture {
    const n = w * h * d;
    const t = new THREE.Data3DTexture(new Uint8Array(rgba ? n * 4 : n).fill(fill), w, h, d);
    t.format = rgba ? THREE.RGBAFormat : THREE.RedFormat;
    t.unpackAlignment = 1;
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.wrapS = t.wrapT = t.wrapR = wrap;
    t.needsUpdate = true;
    if (file) {
      fetch(`${this.textureBase}/${file}`)
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`${r.status}`))))
        .then((buf) => {
          if (this.disposed) return;
          if (buf.byteLength !== n * channels) throw new Error(`${buf.byteLength} bytes for ${w}×${h}×${d}×${channels}`);
          let data = new Uint8Array(buf);
          if (rgba && channels === 1) {
            const grey = data;
            data = new Uint8Array(n * 4);
            for (let k = 0; k < n; k++) {
              data[k * 4] = data[k * 4 + 1] = data[k * 4 + 2] = grey[k];
              data[k * 4 + 3] = 255;
            }
          }
          t.image.data = data;
          t.needsUpdate = true;
          this.onLoad?.();
        })
        .catch((e) => console.warn(`[live] ${label}`, e));
    }
    return t;
  }

  private vlbMaterial(v: NonNullable<DmxFixtureJson["vlbBeam"]>): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      name: "dmx-vlb",
      vertexShader: VLB_VERT,
      fragmentShader: VLB_FRAG,
      uniforms: {
        _ColorFlat: { value: new THREE.Vector4() },
        _AlphaInside: { value: 1 },
        _AlphaOutside: { value: 1 },
        _ConeRadius: { value: new THREE.Vector2(0.1, 1) },
        _AttenuationLerpLinearQuad: { value: 1 },
        _DistanceFallOff: { value: new THREE.Vector3(0, 1, 1) },
        _GlareFrontal: { value: 0.5 },
        _GlareBehind: { value: 0.5 },
        _DrawCap: { value: v.geomCap ? 1 : 0 },
        _CameraParams: { value: new THREE.Vector4() },
        _NoiseVelocityAndScale: { value: new THREE.Vector4() },
        _NoiseParam: { value: new THREE.Vector2() },
        _TiltVector: { value: new THREE.Vector2(-v.tiltFactor[0], v.tiltFactor[1]) }, // Unity -> viewer (x mirrored)
        _ConeSlopeCosSin: { value: new THREE.Vector2(1, 0) },
        _ConeGeomProps: { value: new THREE.Vector2(0, VLB_CONFIG.sides) },
        _DistanceCamClipping: { value: v.cameraClippingDistance },
        _FresnelPow: { value: 1 },
        _DepthBlendDistance: { value: v.depthBlendDistance },
        _LocalForwardDirection: { value: new THREE.Vector3(0, 0, 1) },
        uWorldToObject: { value: new THREE.Matrix4() },
        uNoise: { value: this.noiseTexture() },
        uTime: this.shared.uTime,
        uDepth: this.shared.uDepth,
        uOccDepth: this.shared.uOccDepth,
        uViewport: this.shared.uViewport,
        uNearFar: this.shared.uNearFar,
        uHasDepth: this.shared.uHasDepth,
      },
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide, // Cull Front
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneMinusDstColorFactor,
      blendDst: THREE.OneFactor,
      blendEquation: THREE.AddEquation,
    });
  }

  /**
   * The VLB's parameters for this frame, as VlbFixturePropertySetter puts them on the material (it writes
   * the VolumetricLightBeamSD fields and then the material properties itself, Update*IfNeeded): SetVlbParam
   * (0x4FC89F4) takes the clip's intensities, blending, glare, falloff start, noise and attenuation, and the
   * fixture's zoom × 0.75 as the spot angle, its range as the falloff end and (1 - beamFresnel) × 10 as the
   * fresnel power unless the clip overrides them. Its cone start radius is sourceDiameter / (sourceDiameter +
   * 2 tan(a/2) l) like InternalSetBeamScale's, but with the zoom and range swapped (a = range, l = zoom), as
   * the game passes them; nothing corrects it while the setter caches (in play mode). Then UpdateConeIfNeeded
   * (0x4FC7850) and VLB's getters: maxGeometryDistance = fallOffEnd + max|tiltFactor|, coneRadiusEnd =
   * maxGeometryDistance tan(spot/2), coneAngle = 2 atan2(end - start, maxGeometryDistance), the apex offset,
   * and the geometry's scale (max radius, max radius, maxGeometryDistance).
   */
  private updateVlb(b: BoundFixture, clip: VlbClipData, color: readonly number[]) {
    const vb = b.vlb!, s = b.fx.s, u = vb.mat.uniforms, v = b.fx.j.vlbBeam!;
    const [sd, , , zoom, range] = s.beamScale;
    const deg = THREE.MathUtils.DEG2RAD;
    // VolumetricLightBeamSD's own limits: spotAngle 0.1..179.9, fallOffEnd at least fallOffStart + 0.01
    const spot = THREE.MathUtils.clamp(clip.overrideSpotAngle ? clip.spotAngle : zoom * 0.75, 0.1, 179.9);
    const fallOffEnd = Math.max(clip.overrideFallOffEnd ? clip.fallOffEnd : range, clip.fallOffStart + 0.01);
    const r0 = clip.overrideConeRadiusStart ? clip.coneRadiusStart : sd / (sd + 2 * Math.tan(range * 0.5 * deg) * zoom);
    const maxDist = fallOffEnd + Math.max(Math.abs(v.tiltFactor[0]), Math.abs(v.tiltFactor[1]));
    const r1 = maxDist * Math.tan(spot * 0.5 * deg);
    const cone = 2 * Math.atan2(r1 - r0, maxDist);
    const ratio = r0 / r1;
    const apex = ratio === 1 ? 3.4028235e38 : (maxDist * ratio) / (1 - ratio);
    const maxR = Math.max(r0, r1);
    vb.mesh.scale.set(maxR, maxR, maxDist);
    u._ColorFlat.value.set(color[0], color[1], color[2], color[3]);
    u._AlphaInside.value = clip.intensityInside;
    u._AlphaOutside.value = clip.intensityOutside;
    u._ConeRadius.value.set(Math.max(r0, VLB_EPS), Math.max(r1, VLB_EPS));
    u._ConeSlopeCosSin.value.set(Math.cos(cone / 2), Math.sin(cone / 2));
    u._ConeGeomProps.value.set(apex >= 0 ? Math.max(Math.abs(apex), VLB_EPS) : -Math.max(Math.abs(apex), VLB_EPS), VLB_CONFIG.sides);
    u._DistanceFallOff.value.set(clip.fallOffStart, fallOffEnd, maxDist);
    u._FresnelPow.value = clip.overrideFresnelPow ? clip.fresnelPow : (1 - s.fresnel) * 10;
    u._GlareFrontal.value = clip.glareFrontal;
    u._GlareBehind.value = clip.glareBehind;
    u._AttenuationLerpLinearQuad.value = clip.attenuationEquation === 0 ? 0 : clip.attenuationEquation === 1 ? 1 : clip.attenuationCustomBlending;
    // noiseMode 0 = off (the VLB_NOISE_3D keyword cleared: an intensity of 0 does the same), 1 = world space
    u._NoiseParam.value.set(clip.noiseMode ? clip.noiseIntensity : 0, clip.noiseMode === 1 ? 0 : 1);
    const vel = clip.noiseVelocityUseGlobal ? VLB_CONFIG.noiseVelocity : clip.noiseVelocityLocal;
    u._NoiseVelocityAndScale.value.set(vel[0], vel[1], vel[2], clip.noiseScaleUseGlobal ? VLB_CONFIG.noiseScale : clip.noiseScaleLocal);
    const [src, dst] = VLB_BLEND[clip.blendingMode] ?? VLB_BLEND[1];
    if (vb.mat.blendSrc !== src || vb.mat.blendDst !== dst) {
      vb.mat.blendSrc = src;
      vb.mat.blendDst = dst;
      vb.mat.needsUpdate = true;
    }
    const fwd = clip.skewingLocalForwardDirection ?? [0, 0, 1];
    u._LocalForwardDirection.value.set(-fwd[0], fwd[1], fwd[2]).normalize(); // Unity -> viewer
    // the slope used by GetInsideBeamFactorFromObjectSpacePos (beforeRender)
    vb.mat.userData.cone = { apex, sinHalf: Math.abs(Math.sin(cone / 2)) };
  }

  private textures3d = new Map<string, THREE.Data3DTexture>();

  /** A 3D texture of dmx.json's `textures3d`, as RGBA, loaded once; mid-grey until it's in (or if it isn't there). */
  private texture3d(name: string | undefined): THREE.Data3DTexture {
    const size = name ? this.engine.data.textures3d?.[name] : undefined;
    const key = size ? name! : "";
    let t = this.textures3d.get(key);
    if (!t) {
      const [w, h, d, wrap, channels] = size ?? [1, 1, 1, 0, 1];
      // Unity's TextureWrapMode (Laser3Dtex2510: 2, Mirror; WebGL has no MirrorOnce, 3)
      const mode = wrap === 1 ? THREE.ClampToEdgeWrapping : wrap >= 2 ? THREE.MirroredRepeatWrapping : THREE.RepeatWrapping;
      t = this.load3d(size ? this.engine.data.textures[name!] : undefined, [w, h, d], channels ?? 4, true, mode, 128, name ?? "");
      this.textures3d.set(key, t);
    }
    return t;
  }

  private laserMaterial(m: DmxMaterialJson): THREE.ShaderMaterial {
    const f = (k: string, d = 0) => m.floats[k] ?? d;
    const uniforms: Record<string, THREE.IUniform> = {
      _Time: { value: new THREE.Vector4() },
      _BaseColor: { value: new THREE.Vector4(...(m.colors._BaseColor ?? [1, 1, 1, 0])) },
      _Zoom: { value: f("_Zoom", 10) },
      _NoiseScroll: { value: new THREE.Vector4(...(m.colors._NoiseScroll ?? [0, 0, 0, 0])) },
      _Volume: { value: this.texture3d(m.textures._Volume?.[0]) },
    };
    for (const k of LASER_FLOATS) uniforms[k] = { value: f(k) };
    return new THREE.ShaderMaterial({
      name: "dmx-laser",
      vertexShader: LASER_VERT,
      fragmentShader: LASER_FRAG,
      uniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide, // Cull Off
      forceSinglePass: true, // a flat additive quad: one pass draws both faces
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      blendEquation: THREE.AddEquation,
    });
  }

  private flareMaterial(tex: string | null): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      name: "dmx-flare",
      vertexShader: FLARE_VERT,
      fragmentShader: FLARE_FRAG,
      uniforms: {
        _BaseMap: { value: this.texture(tex) ?? this.white },
        _BaseColor: { value: new THREE.Vector4(1, 1, 1, 0) },
        uIntensity: { value: FLARE.intensity },
        uRadius: { value: FLARE.radius },
        uZBias: { value: FLARE.zBias },
        uFade: { value: new THREE.Vector2(FLARE.fadeStart, FLARE.fadeEnd) },
        uArtifact: { value: FLARE.artifact },
        uHasDepth: this.shared.uHasDepth,
        uDepth: this.shared.uDepth,
        uOccDepth: this.shared.uOccDepth,
        uNearFar: this.shared.uNearFar,
      },
      transparent: true,
      depthTest: false, // ZTest Off: the depth samples decide
      depthWrite: false,
      side: THREE.DoubleSide, // built in view space, so a mirrored world matrix would flip it to a back face
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcColorFactor,
      blendEquation: THREE.AddEquation,
    });
  }

  /**
   * MimicLensFlareByBeamCylinder.CorrectionScale (0x4F5C2B4), run when the beam's colour changes: alpha a (the
   * dim; under 0.1 counts as 0); a jump of more than 0.45 holds the quad at minLimit until a falls under 0.5
   * without rising; otherwise from a >= 0.5 it grows to a + 0.5 + a² (between minLimit and 2.5).
   */
  private flareScale(f: NonNullable<BoundFixture["flare"]>, j: DmxFixtureJson, a: number) {
    const minLimit = j.flare!.minLimit;
    const v = a > 0.1 ? a : 0;
    const d = v - f.pre;
    f.pre = v;
    let s = minLimit;
    if (d > 0.45) f.fixed = true;
    else if (f.fixed) {
      if (v < 0.5 && d <= 0) f.fixed = false;
    } else if (a >= 0.5) s = v + 0.5 + v * v;
    const quad = s >= minLimit ? Math.min(s, 2.5) : minLimit;
    f.mesh.scale.setScalar(j.flare!.scaleOffset * quad); // the prefab root at scaleOffset, the quad at this
  }

  private beamMaterial(j: DmxFixtureJson, m: DmxMaterialJson): THREE.ShaderMaterial {
    const f = m.floats, c = m.colors;
    return new THREE.ShaderMaterial({
      name: "dmx-beam",
      vertexShader: BEAM_VERT,
      fragmentShader: BEAM_FRAG,
      uniforms: {
        _BaseMap: { value: this.texture(m.textures._BaseMap?.[0]) },
        _BaseMap_ST: { value: this.st(m, "_BaseMap") },
        _AddMap: { value: this.texture(m.textures._AddMap?.[0]) ?? new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1) },
        _AddMap_ST: { value: this.st(m, "_AddMap") },
        _AddMapScroll: { value: new THREE.Vector4(...((c._AddMapScroll ?? [0, 0, 0, 0]) as [number, number, number, number])) },
        _BaseColor: { value: new THREE.Vector4(1, 1, 1, 0) },
        _BaseMapFactor: { value: j.beamBaseMapFactor },
        _BaseScroll: { value: 0 },
        _SourceDiameter: { value: f._SourceDiameter ?? 0.2 },
        _Zoom: { value: f._Zoom ?? 10 },
        _FresnelPower: { value: f._FresnelPower ?? 1 },
        _ExponentialAttenuation: { value: j.expAtten },
        _RangeAttenPower: { value: f._RangeAttenPower ?? 1 },
        _ZoomAttenPower: { value: f._ZoomAttenPower ?? 2 },
        _RootBoostRange: { value: f._RootBoostRange ?? 0.1 },
        _RootBoostAttenPower: { value: f._RootBoostAttenPower ?? 2 },
        _RootBoostPower: { value: f._RootBoostPower ?? 2 },
        uTime: this.shared.uTime,
        global_BeamIntensity: this.shared.global_BeamIntensity,
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: SIDE[f._CullMode ?? 0] ?? THREE.DoubleSide,
      blending: THREE.CustomBlending,
      blendSrc: BLEND[f._BlendSrc ?? 4],
      blendDst: BLEND[f._BlendDst ?? 1] as THREE.BlendingDstFactor,
      blendSrcAlpha: BLEND[f._BlendSrc ?? 4],
      blendDstAlpha: BLEND[f._BlendDst ?? 1] as THREE.BlendingDstFactor,
    });
  }

  private decalMaterial(m: DmxMaterialJson): THREE.ShaderMaterial {
    const f = m.floats, c = m.colors;
    const mat = new THREE.ShaderMaterial({
      name: "dmx-decal",
      vertexShader: DECAL_VERT,
      fragmentShader: DECAL_FRAG,
      uniforms: {
        uWorldToObject: { value: new THREE.Matrix4() },
        _MainTex: { value: this.texture(m.textures._MainTex?.[0]) },
        _MainTex_ST: { value: this.st(m, "_MainTex") },
        _BaseMapFactor: { value: f._BaseMapFactor ?? 1 },
        _BaseScroll: { value: 0 },
        _SourceDiameter: { value: f._SourceDiameter ?? 0.2 },
        _GoboMin: { value: f._GoboMin ?? 0 },
        _GoboMax: { value: f._GoboMax ?? 17 },
        _LightRange: { value: f._LightRange ?? 17 },
        _NearAtten: { value: f._NearAtten ?? 0.4 },
        _Color: { value: new THREE.Vector4(1, 1, 1, 0) },
        _AlphaRemap: { value: new THREE.Vector2(...((c._AlphaRemap ?? [1, 0]).slice(0, 2) as [number, number])) },
        _MulAlphaToRGB: { value: f._MulAlphaToRGB ?? 1 },
        _AlphaCoefficient: { value: f._AlphaCoefficient ?? 1 },
        _SrcBlend: { value: f._SrcBlend ?? 1 },
        _DstBlend: { value: f._DstBlend ?? 1 },
        global_GoboIntensity: this.shared.global_GoboIntensity,
        uDepth: this.shared.uDepth,
        uViewport: this.shared.uViewport,
        uNearFar: this.shared.uNearFar,
        uInvView: this.shared.uInvView,
      },
      transparent: true,
      depthWrite: false,
      depthTest: false, // ZTest [_ZTest] = 0 (off)
      side: SIDE[f._Cull ?? 1] ?? THREE.BackSide,
      blending: THREE.CustomBlending,
      blendSrc: BLEND[f._SrcBlend ?? 1],
      blendDst: BLEND[f._DstBlend ?? 1] as THREE.BlendingDstFactor,
      blendSrcAlpha: BLEND[f._SrcBlend ?? 1],
      blendDstAlpha: BLEND[f._DstBlend ?? 1] as THREE.BlendingDstFactor,
    });
    return mat;
  }

  private densyokuMaterial(m: DmxMaterialJson): THREE.ShaderMaterial {
    const f = m.floats;
    const program = densyokuProgram(m.shader);
    const noise = Object.entries(m.textures).find(([slot]) => slot.startsWith("_Texture2DAsset"))?.[1][0];
    // RS_DensyokuLight samples its texture through a Gather node, whose slot is named after the node
    const tex = m.textures._Texture2D?.[0] ?? Object.entries(m.textures).find(([slot]) => slot.startsWith("_GatherTexture2D"))?.[1][0];
    return new THREE.ShaderMaterial({
      name: "dmx-densyoku",
      vertexShader: DENSYOKU_VERT,
      fragmentShader: DENSYOKU_FRAG,
      defines: program ? { [program]: "" } : {},
      uniforms: {
        _Texture2D: { value: this.texture(tex) },
        uNoise: { value: this.texture(noise) },
        _Intensity: { value: f._Intensity ?? 1 },
        _BaseColor: { value: new THREE.Vector4(1, 1, 1, 0) },
        uTime: this.shared.uTime,
      },
      transparent: true,
      depthWrite: false,
      // Cull Off for the sphere and the bulbs, Back for the rest (the passes' render state)
      side: program === "SPHERE" || program === "BULB" ? THREE.DoubleSide : THREE.FrontSide,
      blending: THREE.CustomBlending,
      blendSrc: THREE.SrcAlphaFactor,
      blendDst: THREE.OneFactor,
    });
  }

  /** Draw the floor pools (off: cones and string lights only, and no depth pass). A viewer option. */
  pools = true;

  /** Without pools, free their depth targets (tens of MB at 4K) until they're needed again. */
  private freeUnusedDepth() {
    if (this.stats.flares || this.stats.vlbs || this.adopted.some((m) => shown(m))) return;
    this.occTarget?.dispose();
    this.occTarget = null;
    if (this.pools || !this.depthTarget) return;
    this.depthTarget.dispose();
    this.depthTarget = null;
    this.depthKey = null;
  }

  /** The live's clock for the shaders (update() sets it too): the adopted decals' spin and strobe run on it. */
  setTime(t: number) {
    this.shared.uTime.value = t;
  }

  /** Hide every light (the viewer's "moving lights off"). */
  hide() {
    this.freeUnusedDepth();
    for (const b of this.bound) {
      for (const part of [b.beam, b.gobo, b.color, b.flare, b.vlb, b.laser]) if (part) part.mesh.visible = false;
      // a seek hides the lights while the engine catches up: start the flares' size state afresh
      if (b.flare) Object.assign(b.flare, { pre: 0, fixed: false, color: [-1, -1, -1, -1] });
    }
    this.stats = { beams: 0, pools: 0, colors: 0, flares: 0, vlbs: 0, lasers: 0 };
  }

  /** A venue Transform's world position and rotation in Unity space (for the aimed lights), by path id. */
  nodePose(pid: number): { pos: [number, number, number]; rot: [number, number, number, number] } | null {
    let pose = this.nodePoses.get(pid);
    if (pose === undefined) {
      const n = this.byPid.get(pid);
      pose = null;
      if (n) {
        // the venue never moves: read once (the scene is mirrored in x from Unity's)
        const p = n.getWorldPosition(new THREE.Vector3());
        const q = n.getWorldQuaternion(new THREE.Quaternion());
        pose = { pos: [-p.x, p.y, p.z], rot: [q.x, -q.y, -q.z, q.w] };
      }
      this.nodePoses.set(pid, pose);
    }
    return pose;
  }

  /** Apply the engine's fixture state for video time t; `aim` overrides some lights' pan/tilt (DmxEngine.aim). */
  update(t: number, aim?: Map<number, [number, number]>) {
    this.freeUnusedDepth();
    this.shared.uTime.value = t;
    this.shared.global_BeamIntensity.value = this.engine.beamIntensity;
    this.shared.global_GoboIntensity.value = this.engine.goboIntensity;
    if (!this.engine.ready) {
      // still catching up with a seek (or loading): draw nothing rather than the fast-forward
      this.hide();
      return;
    }
    const stats = { beams: 0, pools: 0, colors: 0, flares: 0, vlbs: 0, lasers: 0 };
    const vlbs = this.engine.vlbBeams();
    // the timeline's ActivationTracks (parts whose object is switched off) and laser material AnimationTracks
    const inactive = this.engine.inactiveParts();
    const floats = this.engine.materialFloats();
    for (const b of this.bound) {
      const s = b.fx.s, j = b.fx.j;
      const off = inactive.get(j.id);
      const aimed = aim?.get(j.id);
      const pan = aimed ? aimed[0] : s.pan, tilt = aimed ? aimed[1] : s.tilt;
      if (b.pan) setAngleAxis(b.pan.node, pan, b.pan.axis);
      if (b.tilt) {
        if (b.tilt.node === b.pan?.node) {
          // same transform: InternalSetTilt rotates about localRotation × axis, replacing the pan
          TMP_V.copy(b.tilt.axis).applyQuaternion(new THREE.Quaternion(b.tilt.node.quaternion.x, -b.tilt.node.quaternion.y, -b.tilt.node.quaternion.z, b.tilt.node.quaternion.w));
          setAngleAxis(b.tilt.node, tilt, TMP_V.normalize());
        } else setAngleAxis(b.tilt.node, tilt, b.tilt.axis);
      }
      // LateUpdate: strobe on the dimmer, then colour and renderer state
      let dim = s.dim;
      if (dim > j.minimumDim && s.strobeSwitch !== 0) {
        const fade = 1 + Math.min(Math.max(s.strobeSwitch, 0), 1) * (Math.cos(t * s.strobeSpeed * Math.PI * 12) * 0.5 + 0.5 - 1);
        dim *= fade > 0.9 ? fade : 0;
      }
      const on = j.minimumDim < dim;
      const color = [c32(s.r), c32(s.g), c32(s.b), c32(dim)] as const;
      // VolumetricLightBeamSwitcher (0x4FCA2E8 / 0x4FCA288): while a clip has the VLB on, its defaultBeam
      // GameObject (the BeamCylinder) is inactive and the VLB's renderer is on above minimumDim (set_BeamEnabled)
      const clip = b.vlb ? vlbs.get(j.id) : undefined;
      // InternalSetBeamScale (0x4FC1EF8)
      const [sd, shx, shy, zoom, range] = s.beamScale;
      const tz = Math.tan(THREE.MathUtils.degToRad(zoom * 0.5));
      const dEnd = 2 * tz * range + sd;
      if (b.beamNode) b.beamNode.scale.set(dEnd * shx, range, dEnd * shy);
      if (b.beam) {
        const u = b.beam.mat.uniforms;
        b.beam.mesh.visible = (on || !!j.alwaysShowBeam) && !(clip && b.vlb!.hidden.includes(b.beam.mesh)) && !off?.has("beam");
        if (b.beam.mesh.visible) stats.beams++;
        u._BaseColor.value.set(color[0], color[1], color[2], color[3]);
        u._SourceDiameter.value = sd / dEnd;
        u._Zoom.value = zoom;
        u._BaseMapFactor.value = s.beamBaseMapFactor;
        u._BaseScroll.value = s.rollAngle;
        u._FresnelPower.value = s.fresnel;
        u._ZoomAttenPower.value = s.zoomAtten;
        u._RangeAttenPower.value = s.rangeAtten;
        u._RootBoostPower.value = s.rootBoost[0];
        u._RootBoostRange.value = s.rootBoost[1];
        u._RootBoostAttenPower.value = s.rootBoost[2];
        u._BaseMap.value = this.texture(s.beamTex) ?? this.white;
      }
      if (b.vlb) {
        b.vlb.mesh.visible = !!clip && j.vlbBeam!.minimumDim < dim && !off?.has("vlb");
        if (clip && b.vlb.mesh.visible) {
          stats.vlbs++;
          this.updateVlb(b, clip, [s.r, s.g, s.b, dim]); // InternalSetColor: the colour as set, not quantized
        }
      }
      // ApplyBsParamToLensFlare (0x4F5C204): shown while the beam renderer is on and its colour's alpha > 0
      // (the switcher points the flare's BeamShaderParamReference at whichever beam is live)
      if (b.flare) {
        const f = b.flare;
        f.mesh.visible = (clip ? b.vlb!.mesh.visible : !!b.beam?.mesh.visible) && color[3] > 0 && !off?.has("flare");
        if (f.mesh.visible) {
          stats.flares++;
          f.mat.uniforms._BaseColor.value.set(color[0], color[1], color[2], color[3]);
          if (color.some((c, k) => c !== f.color[k])) {
            f.color = [...color];
            this.flareScale(f, j, color[3]);
          }
        }
      }
      // InternalSetGoboScale (0x4FC2120)
      if (b.goboNode || b.gobo) {
        // goboAttenuation goes to _Attenuation, which the shader declares but never reads
        const [gsd, gshx, gshy, gzoom, gz, gmin, gmax] = s.goboScale;
        const gt = Math.tan(THREE.MathUtils.degToRad(gzoom * 0.5));
        const span = gmax - gmin;
        const dMin = 2 * gt * gmin + gsd;
        const dMax = 2 * gt * span + dMin;
        const k = (1 + gz) * dMax;
        if (b.goboNode) {
          b.goboNode.scale.set(Math.max(1e-4, k * gshx), Math.max(1e-4, span), Math.max(1e-4, k * gshy));
          b.goboNode.position.set(b.goboRest!.x, -gmin, b.goboRest!.z);
        }
        if (b.gobo) {
          const u = b.gobo.mat.uniforms;
          // a Zero/One blend leaves the frame as it is: skip the draw (and its full-volume fill)
          b.gobo.mesh.visible = this.pools && on && s.goboAlpha > 0 && s.goboSrcBlend !== 0 && !(clip && b.vlb!.hidden.includes(b.gobo.mesh)) &&
            !off?.has("gobo");
          if (b.gobo.mesh.visible) stats.pools++;
          u._Color.value.set(color[0], color[1], color[2], color[3]);
          u._SourceDiameter.value = dMin / dMax;
          u._GoboMin.value = gmin;
          u._GoboMax.value = gmax;
          u._BaseMapFactor.value = s.goboBaseMapFactor;
          u._BaseScroll.value = -s.rollAngle;
          u._AlphaCoefficient.value = s.goboAlpha;
          u._SrcBlend.value = s.goboSrcBlend;
          const src = BLEND[s.goboSrcBlend] as THREE.BlendingSrcFactor | undefined;
          if (src !== undefined && b.gobo.mat.blendSrc !== src) {
            b.gobo.mat.blendSrc = src;
            b.gobo.mat.blendSrcAlpha = src;
          }
          u._MainTex.value = this.texture(s.goboTex) ?? this.white;
        }
      }
      if (b.laser) {
        b.laser.mesh.visible = on && !off?.has("laser");
        if (b.laser.mesh.visible) {
          stats.lasers++;
          const u = b.laser.mat.uniforms;
          u._BaseColor.value.set(color[0], color[1], color[2], color[3]);
          u._Zoom.value = zoom;
          u._Time.value.set(t / 20, t, t * 2, t * 3); // Unity's _Time (the video's clock)
          const set = floats.get(j.id);
          for (const k of LASER_FLOATS) u[k].value = set?.[k] ?? b.laser.floats[k];
        }
      }
      if (b.color) {
        b.color.mesh.visible = on && !off?.has("color");
        if (b.color.mesh.visible) stats.colors++;
        b.color.mat.uniforms._BaseColor.value.set(color[0], color[1], color[2], color[3]);
      }
    }
    this.stats = stats;
  }

  /**
   * Before drawing the frame: the decals' depth (the opaque scene without the DMX layer) and the view's
   * uniforms. The scene's world matrices must be this frame's already (the gobos' and beams' object space is read
   * from them): LiveStage.updateWorld and LiveSetting.render work them out first.
   */
  beforeRender(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, viewport: THREE.Vector4) {
    if (this.stats.vlbs) this.vlbCamera(camera);
    this.shared.uHasDepth.value = 0;
    // the pools, the flares' occlusion test, the VLBs' depth blend and the adopted decals read it
    const adopted = this.adopted.filter((m) => shown(m));
    if (!this.stats.flares && !this.stats.vlbs && !adopted.length && (!this.hasDecals || !this.bound.some((b) => b.gobo?.mesh.visible))) return;
    const pr = renderer.getPixelRatio();
    const w = Math.max(1, Math.floor(viewport.z * pr)), h = Math.max(1, Math.floor(viewport.w * pr));
    let target = this.depthTarget;
    if (!target || target.width !== w || target.height !== h) {
      target?.dispose();
      target = new THREE.WebGLRenderTarget(w, h, { depthTexture: new THREE.DepthTexture(w, h), depthBuffer: true });
      target.depthTexture!.type = THREE.UnsignedIntType;
      this.depthTarget = target;
    }
    const cam = camera as THREE.PerspectiveCamera;
    const key = this.depthKey ?? (this.depthKey = new Float64Array(34));
    const m = cam.matrixWorld.elements, pm = cam.projectionMatrix.elements;
    let same = key[32] === w && key[33] === h;
    for (let k = 0; k < 16 && same; k++) same = key[k] === m[k] && key[16 + k] === pm[k];
    if (!same) {
      key.set(m, 0);
      key.set(pm, 16);
      key[32] = w;
      key[33] = h;
      this.drawDepth(renderer, scene, cam, target);
    }
    this.shared.uDepth.value = target.depthTexture;
    this.shared.uOccDepth.value = target.depthTexture; // min(receivers, receivers) without the occluders' pass
    if (this.stats.flares || this.stats.vlbs || adopted.length) {
      let occ = this.occTarget;
      if (!occ || occ.width !== w || occ.height !== h) {
        occ?.dispose();
        occ = new THREE.WebGLRenderTarget(w, h, { depthTexture: new THREE.DepthTexture(w, h), depthBuffer: true });
        occ.depthTexture!.type = THREE.UnsignedIntType;
        this.occTarget = occ;
      }
      this.drawOccluders(renderer, scene, cam, occ);
      this.shared.uOccDepth.value = occ.depthTexture;
    }
    this.shared.uHasDepth.value = 1;
    this.shared.uViewport.value.set(Math.floor(viewport.x * pr), Math.floor(viewport.y * pr), w, h); // as setViewport floors it
    this.shared.uNearFar.value.set(cam.near, cam.far);
    this.shared.uInvView.value.copy(cam.matrixWorld);
    for (const b of this.bound) {
      if (b.gobo?.mesh.visible) b.gobo.mat.uniforms.uWorldToObject.value.copy(b.gobo.mesh.matrixWorld).invert();
    }
    const time = this.shared.uTime.value;
    for (const m of adopted) {
      const mat = m.material as THREE.ShaderMaterial;
      const mb = mat.userData.mirrorBallDecal as { baseScroll: number; strobeSwitch: number; strobeSpeed: number };
      m.updateWorldMatrix(true, false);
      mat.uniforms.uWorldToObject.value.copy(m.matrixWorld).invert();
      mat.uniforms._BaseScroll.value = time * mb.baseScroll * -0.3;
      mat.uniforms.uStrobe.value = mb.strobeSwitch * (Math.cos(time * mb.strobeSpeed * 2 * Math.PI) * 0.5 - 0.5) + 1;
    }
  }

  /**
   * Draw these meshes' MirrorBallDecal materials (createMirrorBallDecalMaterial) with this renderer's scene depth:
   * the receivers' and the members' (they land on both), redrawn while one shows.
   */
  adoptDecals(meshes: THREE.Mesh[]) {
    for (const m of meshes) {
      const mat = m.material as THREE.ShaderMaterial;
      if (!mat.userData?.mirrorBallDecal || this.adopted.includes(m)) continue;
      for (const k of ["global_GoboIntensity", "uDepth", "uOccDepth", "uViewport", "uNearFar", "uInvView"] as const) {
        mat.uniforms[k] = this.shared[k];
      }
      m.renderOrder = 4500; // event 450, BeforeRenderingTransparents: after the members, before the particles
      this.adopted.push(m);
    }
  }

  /**
   * BeamGeometrySD.UpdateCameraRelatedProperties (per camera): _CameraParams = (camera forward in the beam's
   * space, how far inside the cone the camera is: GetInsideBeamFactorFromObjectSpacePos, 0x4E71994: -1 behind
   * the apex plane, else clamp((|sin(coneAngle/2)| - |r| / |(r, z + apexOffset)|) / 0.1, -1, 1)), plus the
   * renderer's world-to-object matrix the shader reads.
   */
  private vlbCamera(camera: THREE.Camera) {
    const camPos = camera.getWorldPosition(VLB_TMP.camPos);
    const fwd = camera.getWorldDirection(VLB_TMP.camFwd);
    const inv = VLB_TMP.inv;
    for (const b of this.bound) {
      const vb = b.vlb;
      if (!vb?.mesh.visible) continue;
      const u = vb.mat.uniforms;
      u.uWorldToObject.value.copy(vb.mesh.matrixWorld).invert();
      inv.copy(vb.holder.matrixWorld).invert();
      const p = VLB_TMP.p.copy(camPos).applyMatrix4(inv);
      const f = VLB_TMP.f.copy(fwd).transformDirection(inv);
      const { apex, sinHalf } = vb.mat.userData.cone as { apex: number; sinHalf: number };
      let inside = -1;
      if (p.z >= 0) {
        const r = Math.hypot(p.x, p.y), len = Math.hypot(r, p.z + apex);
        inside = Math.max(-1, Math.min(1, (sinHalf - (len > 1e-5 ? r / len : 0)) / 0.1));
      }
      u._CameraParams.value.set(f.x, f.y, f.z, inside);
    }
  }

  /**
   * The pools' depth: the receivers only (no members, layer-25 renderers or transparents), selected by
   * camera layer, the plain ones with a shared depth-only material per side, the alpha-tested ones with
   * a depth material that keeps their cutout.
   */
  private drawDepth(renderer: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.Camera, target: THREE.WebGLRenderTarget) {
    this.depthPasses++;
    const prevTarget = renderer.getRenderTarget();
    const prevMask = cam.layers.mask;
    const prevBackground = scene.background;
    const prevOverride = scene.overrideMaterial;
    const prevAutoClear = renderer.autoClear;
    scene.background = null;
    renderer.setRenderTarget(target);
    renderer.clear(true, true, false);
    renderer.autoClear = false;
    const layers = [RECEIVER_LAYERS.front, RECEIVER_LAYERS.double, RECEIVER_LAYERS.back];
    layers.forEach((layer, i) => {
      cam.layers.set(layer);
      scene.overrideMaterial = this.sideDepth[i];
      renderer.render(scene, cam);
    });
    if (this.alphaReceivers.length) {
      scene.overrideMaterial = null;
      const saved = this.alphaReceivers.map((r) => r.material);
      for (const r of this.alphaReceivers) {
        r.material = Array.isArray(r.material) ? r.material.map((x) => this.depthMaterial(x)) : this.depthMaterial(r.material);
      }
      cam.layers.set(RECEIVER_LAYERS.alpha);
      renderer.render(scene, cam);
      this.alphaReceivers.forEach((r, i) => (r.material = saved[i]));
    }
    renderer.autoClear = prevAutoClear;
    renderer.setRenderTarget(prevTarget);
    scene.overrideMaterial = prevOverride;
    scene.background = prevBackground;
    cam.layers.mask = prevMask;
  }

  /**
   * The occluders' depth (OCCLUDER_LAYER: members, their props, layer 25), double-sided with no cutouts:
   * the shaders take the nearer of it and the receivers' depth, which is what the game's camera depth holds.
   */
  private drawOccluders(renderer: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.Camera, target: THREE.WebGLRenderTarget) {
    const prevTarget = renderer.getRenderTarget();
    const prevMask = cam.layers.mask;
    const prevBackground = scene.background;
    const prevOverride = scene.overrideMaterial;
    scene.background = null;
    scene.overrideMaterial = this.sideDepth[1];
    cam.layers.set(OCCLUDER_LAYER);
    renderer.setRenderTarget(target);
    renderer.clear(true, true, false);
    renderer.render(scene, cam);
    renderer.setRenderTarget(prevTarget);
    scene.overrideMaterial = prevOverride;
    scene.background = prevBackground;
    cam.layers.mask = prevMask;
  }

  private alphaTested(src: THREE.Material): boolean {
    const sm = src as THREE.ShaderMaterial;
    if (sm.isShaderMaterial && sm.userData.lightbake) return (sm.uniforms.uAlphaTest?.value ?? 0) > 0;
    if (sm.isShaderMaterial && sm.userData.venueUnlit) return (sm.uniforms.uCutoff?.value ?? 0) > 0;
    return (src.alphaTest ?? 0) > 0;
  }

  /** A depth-only material for an alpha-tested receiver's material: it keeps the cutout. */
  private depthMaterial(src: THREE.Material): THREE.Material {
    let d = this.depthMaterials.get(src);
    if (d) return d;
    let map: THREE.Texture | null = null, alphaTest = 0;
    const sm = src as THREE.ShaderMaterial;
    if (sm.isShaderMaterial && sm.userData.lightbake) {
      // stageLighting.ts lightbake material: base texture on uv0 (× uRepeat), alpha test uAlphaTest
      alphaTest = sm.uniforms.uAlphaTest?.value ?? 0;
      if (alphaTest > 0) {
        map = (sm.uniforms.uBase?.value as THREE.Texture | null) ?? null;
        const r = sm.uniforms.uRepeat?.value as THREE.Vector4 | undefined;
        if (map && r && (r.x !== 1 || r.y !== 1 || r.z !== 0 || r.w !== 0)) {
          map = map.clone();
          map.repeat.set(r.x, r.y);
          map.offset.set(r.z, r.w);
          map.needsUpdate = true;
        }
      }
    } else if (sm.isShaderMaterial && sm.userData.venueUnlit) {
      // stageLighting.ts cutout material: base texture on uv0, discarded below uCutoff
      alphaTest = sm.uniforms.uCutoff?.value ?? 0;
      if (alphaTest > 0) map = (sm.uniforms.uBase?.value as THREE.Texture | null) ?? null;
    } else {
      const b = src as THREE.MeshBasicMaterial;
      alphaTest = b.alphaTest ?? 0;
      if (alphaTest > 0) map = b.map ?? null;
    }
    d = new THREE.MeshBasicMaterial({ colorWrite: false, side: src.side, map: alphaTest > 0 ? map : null, alphaTest: map ? alphaTest : 0 });
    this.depthMaterials.set(src, d);
    return d;
  }

  dispose() {
    this.disposed = true;
    for (const b of this.bound) {
      if (!b.vlb) continue;
      b.vlb.holder.removeFromParent();
      b.vlb.mat.dispose();
    }
    this.vlbGeom?.dispose();
    this.vlbNoise?.dispose();
    for (const t of this.textures3d.values()) t.dispose();
    for (const b of this.bound) b.laser?.mat.dispose();
    this.depthTarget?.dispose();
    this.occTarget?.dispose();
    for (const m of this.depthMaterials.values()) m.dispose();
    for (const m of this.sideDepth) m.dispose();
    for (const t of this.textures.values()) t.dispose();
  }
}
