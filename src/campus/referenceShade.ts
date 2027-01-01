import * as THREE from "three";

/**
 * The reference's buildings' shadows on the game's campus and the members (docs/campus.md "The reference's buildings";
 * issue #887): stage 38's surfaces the day relights (daylight.ts) and the members' toon passes read the reference's shadow
 * maps (referenceShadows.ts) as its own programs do (their tap() and shadowAt(), FEW), and take what a shadow does to its
 * light (its light(): the sun's share gone, the sky's cooled, the dusk's side light dropped). By day only: the walk's Night
 * (and a show's) is the game's own.
 *
 * - Stage 38's lightbake surfaces are unlit, so their colour is multiplied by light(shadowed) / light(lit) on their normal,
 *   raised to 1 / 2.2 as its lens's tone() does (the walk's picture holds gamma-space colour).
 * - The members' toon shader reads URP's main light shadow (its attenuation into the game's own first and second shade
 *   steps, by `_ReceiveShadowMappingAmount`); the port's lookup was a stub (fully lit), so it reads the reference's maps.
 *
 * Only where the reference's shadows can fall (REACH, boxes on the ground from its pieces along the sun, set each hour)
 * does a fragment look: the rest of the campus pays for a test.
 */

/** Boxes on the ground (walk's space: min x, min z, max x, max z) where its shadows can fall, at most this many. */
export const REACH_BOXES = 4;

/** The uniforms every receiver shares (their values set by referenceShadows.ts while its maps are drawn; none: no look). */
export const RECEIVE: Record<string, { value: unknown }> = {
  uRefNear: { value: null },
  uRefFar: { value: null },
  uRefNearM: { value: new THREE.Matrix4() },
  uRefFarM: { value: new THREE.Matrix4() },
  uRefSunDir: { value: new THREE.Vector3(0, 1, 0) },
  uRefSun: { value: new THREE.Vector3() },
  uRefSky: { value: new THREE.Vector3() },
  uRefGround: { value: new THREE.Vector3() },
  uRefDawn: { value: 0 },
  uRefDusk: { value: 0 },
  uRefShift: { value: new THREE.Vector3() },
  uRefReach: { value: Array.from({ length: REACH_BOXES }, () => new THREE.Vector4()) },
  uRefReachN: { value: 0 },
};

/** Its shadowAt() and light() for receivers (GLSL ES 3.00, as three compiles both shaders), on the walk's positions. */
const RECEIVE_GLSL = /* glsl */ `
precision highp sampler2DShadow;
uniform sampler2DShadow uRefNear, uRefFar;
uniform mat4 uRefNearM, uRefFarM;
uniform vec3 uRefSunDir, uRefSun, uRefSky, uRefGround, uRefShift;
uniform float uRefDawn, uRefDusk;
uniform vec4 uRefReach[${REACH_BOXES}];
uniform int uRefReachN;
const vec2 REF_DISC[12] = vec2[](vec2(-.326,-.406),vec2(-.840,-.074),vec2(-.696,.457),vec2(-.203,.621),vec2(.962,-.195),vec2(.473,-.480),vec2(.519,.767),vec2(.185,-.893),vec2(.507,.064),vec2(.896,.412),vec2(-.322,-.933),vec2(-.792,-.598));
float refHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(.1031, .103, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
// its tap() with FEW: four, and the other eight only where those four differ
float refTap(sampler2DShadow s, vec3 q, float r, float a) {
  float c = cos(a), n = sin(a), t = 0.; mat2 m = mat2(c, n, -n, c);
  t = textureLod(s, vec3(q.xy + m * REF_DISC[2] * r, q.z), 0.) + textureLod(s, vec3(q.xy + m * REF_DISC[4] * r, q.z), 0.)
    + textureLod(s, vec3(q.xy + m * REF_DISC[6] * r, q.z), 0.) + textureLod(s, vec3(q.xy + m * REF_DISC[10] * r, q.z), 0.);
  if (t == 0. || t == 4.) return t * .25;
  for (int i = 0; i < 12; i++) if (i != 2 && i != 4 && i != 6 && i != 10) t += textureLod(s, vec3(q.xy + m * REF_DISC[i] * r, q.z), 0.);
  return t / 12.;
}
// its shadowAt(): the near map, blending into the far one at its edge (p in its space)
float refShadowAt(vec3 p, vec3 n, float push) {
  float g = 1. - clamp(dot(n, uRefSunDir), 0., 1.);
  float a = 6.283 * refHash(gl_FragCoord.xy);
  vec3 q = (uRefNearM * vec4(p + n * (.02 + .05 * g) + uRefSunDir * push, 1.)).xyz * .5 + .5;
  vec2 e = abs(q.xy - .5); float edge = max(e.x, e.y);
  float s = 1.;
  if (edge < .49) s = refTap(uRefNear, q - vec3(0, 0, .00022), .0009, a);
  float k = smoothstep(.42, .49, edge);
  if (k > 0.) {
    vec3 f = (uRefFarM * vec4(p + n * (.10 + .28 * g) + uRefSunDir * push, 1.)).xyz * .5 + .5;
    vec2 h = abs(f.xy - .5);
    float t = max(h.x, h.y) < .497 ? refTap(uRefFar, f - vec3(0, 0, .0004), .00045, a) : 1.;
    s = mix(s, t, k);
  }
  return s;
}
bool refReaches(vec3 w) {
  for (int i = 0; i < ${REACH_BOXES}; i++) {
    if (i >= uRefReachN) break;
    vec4 b = uRefReach[i];
    if (w.x > b.x && w.z > b.y && w.x < b.z && w.z < b.w) return true;
  }
  return false;
}
// the sun's reach at a point of the walk (1 where its shadows can't fall)
float refSunAt(vec3 w, vec3 n) {
  return refReaches(w) ? refShadowAt(w - uRefShift, n, .2) : 1.;
}
// its light() on albedo 1, by day (no lamps): the sky and ground, the sun's key, the cool fill in shadow
vec3 refLight(vec3 n, float occ) {
  float d = smoothstep(-.08, .42, dot(n, uRefSunDir)) * occ;
  vec3 amb = mix(uRefGround, uRefSky, n.y * .5 + .5);
  amb *= mix(1., .68 + .32 * occ, uRefDawn + .5 * uRefDusk);
  float vertical = 1. - abs(n.y), daylight = 1. - max(uRefDawn, uRefDusk);
  amb *= mix(vec3(.71, .76, .91), vec3(1.), occ);
  amb += vertical * (1. - d) * daylight * vec3(.078, .093, .117);
  vec3 key = uRefSun * d + vertical * vec3(.18, .093, .059) * uRefDusk * (.45 + .55 * occ);
  return amb + key;
}
// what its shadow does to a surface's colour there, in gamma (1 in the sun)
vec3 refShade(vec3 w, vec3 n) {
  float occ = refSunAt(w, n);
  if (occ >= 1.) return vec3(1.);
  return pow(refLight(n, occ) / max(refLight(n, 1.), vec3(1e-4)), vec3(1. / 2.2));
}
`;

const withReceive = (frag: string): string => {
  if (!frag.includes("void main()")) throw new Error("referenceShade: a receiver without its main()");
  return frag.replace("void main()", `${RECEIVE_GLSL}\nvoid main()`);
};

/** The lightbake shader's end (stageLighting.ts FRAG), where its colour is written. */
const LIGHTBAKE_OUT = "#ifdef ALPHA_BASE_ONLY\n  gl_FragColor = vec4(core, base.a);";

/** Stage 38's lightbake shader (as daylight.ts patches it) taking the reference's shadows. */
export function receiveInLightbake(frag: string): string {
  if (!frag.includes(LIGHTBAKE_OUT)) throw new Error("referenceShade: the lightbake shader changed (stageLighting.ts FRAG)");
  return withReceive(frag).replace(LIGHTBAKE_OUT,
    `core *= refShade(vWorldPos, normalize(vWorldNormal) * (gl_FrontFacing ? 1. : -1.));\n${LIGHTBAKE_OUT}`);
}

/**
 * The toon shader's main light shadow (uberToonGame.ts's forward passes): the stubbed sample, its strength, and the
 * test that a point outside the shadow map is lit; after it the attenuation is the reference's (v_TEXCOORD0: the world
 * position, as its view vector takes it).
 */
const TOON_SHADOW = `    u_xlat16_54 = (u_xlatb0.x) ? float(1.0) : u_xlat16_54;\n`;
const TOON_STUB = `    u_xlat16_0.x = 1.0;\n    u_xlat16_54 = float((-_MainLightShadowParams.x) + 1.0);\n`;
const TOON_WORLD = "(-v_TEXCOORD0.xyz) + _WorldSpaceCameraPos.xyzx.xyz";

/** A toon forward pass's fragment shader with the reference's shadows, or null where it hasn't that main light shadow. */
export function receiveInToon(frag: string): string | null {
  const at = frag.indexOf(TOON_STUB);
  if (at < 0 || frag.indexOf(TOON_STUB, at + 1) >= 0 || !frag.includes(TOON_WORLD)) return null;
  const end = frag.indexOf(TOON_SHADOW, at);
  if (end < 0) return null;
  const cut = end + TOON_SHADOW.length;
  return withReceive(frag.slice(0, cut) + "    u_xlat16_54 = refSunAt(v_TEXCOORD0.xyz, uRefSunDir);\n" + frag.slice(cut));
}

/** A model's toon passes (a member's, built: member.ts) made to take the reference's shadows, once each. */
export function receiveOnModel(model: THREE.Object3D) {
  model.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const sm = m as THREE.ShaderMaterial;
      if (!sm.isShaderMaterial || sm.userData.refShade) continue;
      const frag = receiveInToon(sm.fragmentShader);
      if (!frag) {
        // (a forward pass is where URP's main light shadow is read: uberToonGame.ts regenerated, its lines changed)
        if (sm.name.endsWith("(ForwardLit)")) console.warn(`[campus] ${sm.name}: no main light shadow to take the reference's shadows`);
        continue;
      }
      sm.userData.refShade = true; // (a light's shadow strength: Unity's default, 1; the port's 0 stood for no shadows)
      sm.fragmentShader = frag;
      Object.assign(sm.uniforms, RECEIVE);
      sm.needsUpdate = true;
    }
  });
}

/**
 * Where its shadows can fall for the sun's `toSun`: from each piece's sphere (walk's space) down along the sun 2r + 10 m
 * (the ground before it may lie lower than its foot), boxed, the boxes that overlap joined, then the nearest joined till
 * REACH_BOXES are left. Its terrain (`land`) is left out: it shades only itself.
 */
export function reachOf(spheres: readonly THREE.Sphere[], toSun: THREE.Vector3): THREE.Vector4[] {
  if (toSun.y <= 0.05) return [];
  const boxes = spheres.map(({ center: c, radius: r }) => {
    const drop = 2 * r + 10, dx = (-toSun.x / toSun.y) * drop, dz = (-toSun.z / toSun.y) * drop;
    return new THREE.Vector4(Math.min(c.x, c.x + dx) - r, Math.min(c.z, c.z + dz) - r, Math.max(c.x, c.x + dx) + r, Math.max(c.z, c.z + dz) + r);
  });
  const join = (a: THREE.Vector4, b: THREE.Vector4) =>
    new THREE.Vector4(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.z, b.z), Math.max(a.w, b.w));
  const area = (b: THREE.Vector4) => (b.z - b.x) * (b.w - b.y);
  const overlap = (a: THREE.Vector4, b: THREE.Vector4) => a.x <= b.z && b.x <= a.z && a.y <= b.w && b.y <= a.w;
  for (let joined = true; joined;) {
    joined = false;
    pairs: for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        if (!overlap(boxes[i], boxes[j])) continue;
        boxes[i] = join(boxes[i], boxes.splice(j, 1)[0]);
        joined = true;
        break pairs;
      }
    }
  }
  while (boxes.length > REACH_BOXES) {
    let best = [0, 1], cost = Infinity;
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const c = area(join(boxes[i], boxes[j])) - area(boxes[i]) - area(boxes[j]);
        if (c < cost) [cost, best] = [c, [i, j]];
      }
    }
    boxes[best[0]] = join(boxes[best[0]], boxes.splice(best[1], 1)[0]);
  }
  return boxes;
}
