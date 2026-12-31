/**
 * The campus's looks by hour and month (the Unity walk's `CampusDaylight`, its numbers and rules; daylight.ts applies
 * them to stage 38). Pure: no three.js, so the rules are tested in node (daylight.test.mjs).
 *
 * Night and Winter (December, February) is the game's own campus. Morning, Lunch and After school are lit as the
 * withdrawn fan site 蓮を散歩's morning, day and dusk (its viewer's presets, viewer/pipeline.js), and the month dresses
 * it: Spring and Green take the snow away and green the trees and lawns. docs/data-not-from-the-dump.md, "The campus
 * by day".
 */
import type { DaySlot } from "./schedule";
import type { Dressing } from "./season";

export type { Dressing };

export type Mood = "Morning" | "Day" | "Dusk" | "Night";

export const moodOf = (slot: DaySlot): Mood =>
  slot === "Morning" ? "Morning" : slot === "Lunch" ? "Day" : slot === "AfterSchool" ? "Dusk" : "Night";


type Rgb = [number, number, number];

/**
 * One of 蓮を散歩's lights: the direction toward the sun in stage 38's Unity frame (its own frame's x is stage 38's −x),
 * the sun's, sky's and ground's light (linear, as three.js holds them), the sky's middle band (sRGB) and its exposure.
 */
export interface Lighting {
  toSun: Rgb;
  sun: Rgb;
  sky: Rgb;
  ground: Rgb;
  mid: Rgb;
  exposure: number;
}

function lighting(toSun: Rgb, sun: Rgb, sky: Rgb, ground: Rgb, mid: string, exposure: number): Lighting {
  const l = Math.hypot(...toSun);
  const hex = parseInt(mid.slice(1), 16);
  return {
    toSun: [-toSun[0] / l, toSun[1] / l, toSun[2] / l], sun, sky, ground,
    mid: [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255], exposure,
  };
}

export const LIGHTS: Record<Exclude<Mood, "Night">, Lighting> = {
  Morning: lighting([0.94, 0.5, -0.27], [1.02, 0.86, 0.74], [0.205, 0.178, 0.425], [0.118, 0.088, 0.232], "#8a74d6", 0.98),
  Day: lighting([-0.62, 0.8, 0.44], [0.86, 0.8, 0.66], [0.325, 0.426, 0.57], [0.25, 0.287, 0.263], "#7cbcf0", 1),
  Dusk: lighting([-0.9, 0.3, 0.16], [1.1, 0.61, 0.39], [0.356, 0.184, 0.294], [0.242, 0.104, 0.132], "#ca819c", 0.96),
};

/** The light on a surface, all round (linear): the sun, most of the sky, a little ground. */
export const ambientOf = (l: Lighting): Rgb => [0, 1, 2].map((i) => l.sun[i] + l.sky[i] * 0.6 + l.ground[i] * 0.2) as Rgb;

/**
 * The hour's light on a lightbake surface, against noon's brightest channel (linear, so dusk is as orange as
 * 蓮を散歩's), and its exposure: the material's colour × tint, its intensity × bright.
 */
export function shade(l: Lighting): { tint: Rgb; bright: number } {
  const c = ambientOf(l);
  const top = Math.max(...ambientOf(LIGHTS.Day));
  return { tint: [c[0] / top, c[1] / top, c[2] / top], bright: l.exposure };
}

/** How much brighter than its night bake a surface is drawn by day (on the evened-out map). */
export const DAY_INTENSITY = 1.35;

/**
 * The colour a renderer takes by day (`CampusDaylight.DayColour`): the night's blue tint on the far buildings, the far
 * hills and the outfield taken off (ours), the outfield's ground by what each mesh is (its name), the rest as the game
 * has it. `night` is the material's own `_BaseColor` (rgba).
 */
export function dayColour(name: string, material: string, night: readonly number[]): number[] {
  const a = night[3] ?? 1;
  if (material === "Sc_bg038_gakuen_tyuukei_02") return [0.8, 0.8, 0.8, a];
  if (material === "Sc_bg038_gakuen_enkei") return [0.86, 0.9, 0.92, a];
  if (material !== "Sc_bg038_gakuen_ground_outfield") return [...night];
  const c = name.includes("grass") || name.endsWith("_base") ? [0.62, 0.78, 0.42]
    : name.includes("track_lane") || name.includes("track_outside") ? [0.86, 0.52, 0.42]
    : name.includes("track_inside") || name.includes("soil") ? [0.82, 0.7, 0.52]
    : name.includes("redtile") ? [0.84, 0.56, 0.48]
    : name.includes("wood") ? [0.62, 0.72, 0.46]
    : name.includes("hodou") ? [0.86, 0.84, 0.8]
    : [0.74, 0.74, 0.74];
  return [...c, a];
}

/** The texture recipes (`CampusDaylight`'s Leaves, WinterLeaves, Hills, Lawns, Outfield), as RECOLOR_GLSL numbers them. */
export const RECOLOR = { none: 0, leaves: 1, winterLeaves: 2, hills: 3, lawns: 4, outfield: 5 } as const;

/**
 * Which recipe a material's texture takes in a look (`CampusDaylight.Relight`), or none: the trees' and bushes' atlas
 * green (in winter with its snow kept white), the lawns' painted snow grass outside winter, and by day the far hills'
 * darker atlas and the outfield's.
 */
export function recolorOf(material: string, mood: Mood, dressing: Dressing): number {
  const day = mood !== "Night";
  if (material === "Sc_bg038_gakuen_prop") return dressing === "Winter" ? RECOLOR.winterLeaves : RECOLOR.leaves;
  if (material === "Sc_bg038_gakuen_ground_main" && dressing !== "Winter") return RECOLOR.lawns;
  if (day && material === "Sc_bg038_gakuen_enkei") return RECOLOR.hills;
  if (day && material === "Sc_bg038_gakuen_ground_outfield") return RECOLOR.outfield;
  return RECOLOR.none;
}

/** Whether a relit material changes in a look at all: by day all of them; at night outside winter the trees and lawns. */
export function relit(material: string, mood: Mood, dressing: Dressing): boolean {
  if (mood !== "Night") return true;
  return dressing !== "Winter" && (material === "Sc_bg038_gakuen_prop" || material === "Sc_bg038_gakuen_ground_main");
}

/** Unity's Color.gamma per channel (Mathf.LinearToGammaSpace: the sRGB curve below 1, v^(1/2.2) from 1). */
export const linearToGamma = (v: number): number =>
  v <= 0 ? 0 : v <= 0.0031308 ? v * 12.92 : v < 1 ? 1.055 * Math.pow(v, 0.4166667) - 0.055 : Math.pow(v, 0.45454545);

/**
 * The members' light by day (`CampusDaylight.Sun`: ChLight, which reaches only the members' layer): the sun's colour
 * (gamma) at the night light's intensity × its brightest channel, so its own colour, shining from the sun
 * (`Quaternion.LookRotation(−toSun)` as Unity euler degrees).
 */
export function sunLight(l: Lighting): { lightEulerUnity: Rgb; color: Rgb } {
  const f = l.toSun.map((v) => -v) as Rgb;
  const deg = 180 / Math.PI;
  return {
    lightEulerUnity: [Math.asin(-f[1]) * deg, Math.atan2(f[0], f[2]) * deg, 0],
    color: l.sun.map(linearToGamma) as Rgb,
  };
}

/** Luminance as `CampusDaylight.Lum` weighs it (0-1 from bytes). */
const lum = (r: number, g: number, b: number) => (r * 0.299 + g * 0.587 + b * 0.114) / 255;

/**
 * A baked map's brightness to even it out by (`CampusDaylight.Evened`): the 90th percentile of its texels in use (none
 * darker than 3/255), the brightest the night's lamps don't reach, at least 0.05. `rgba`: its texels, 4 bytes each.
 */
export function percentile90(rgba: ArrayLike<number>): number {
  const counts = new Array<number>(256).fill(0);
  let used = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    const l = Math.floor(lum(rgba[i], rgba[i + 1], rgba[i + 2]) * 255);
    if (l < 3) continue;
    counts[l]++;
    used++;
  }
  for (let l = 0, seen = 0; l < 256 && used > 0; l++) if ((seen += counts[l]) >= used * 0.9) return Math.max(l / 255, 0.05);
  return 1;
}

/**
 * The day's shader code, added to the lightbake shader's copies the campus relights (daylight.ts) and to the far hills'
 * basic material: `dayEven` (the baked map grey, its range evened: 0.62 + 0.38 × (lum / p90)^0.7, none below 0.62) and
 * `dayRecolor` (the RECOLOR recipes, on the texture as stored, gamma; `v` is the texel's row from Unity's bottom, 0-1).
 * The colours are the Unity walk's (ours).
 */
export const DAY_GLSL = /* glsl */ `
uniform float uDayEven;
uniform int uDayRecolor;
float dayLum(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
vec3 dayEven(vec3 dlm) {
  if (uDayEven <= 0.0) return dlm;
  return vec3(0.62 + 0.38 * pow(clamp(dayLum(dlm) / uDayEven, 0.0, 1.0), 0.7));
}
vec3 dayFoliage(vec3 c, float v, bool winter, float lift) {
  c = min(c * lift, 1.0);
  // (the atlas's bottom sixth is the far hills: all of it greened, not only its bluish snow)
  bool hills = v < 0.17;
  float l = dayLum(c);
  float leaf = hills ? 1.0 : smoothstep(0.015, 0.06, c.b - (c.r + c.g) * 0.5);
  float snowy = smoothstep(0.42, 0.62, l);
  vec3 white = vec3(l, l, min(1.0, l * 1.02));
  vec3 g = hills ? mix(vec3(0.16, 0.26, 0.20), vec3(0.42, 0.56, 0.40), clamp(l / 0.45, 0.0, 1.0))
    : mix(vec3(0.10, 0.20, 0.08), vec3(0.52, 0.70, 0.30), pow(clamp(l / 0.5, 0.0, 1.0), 0.8));
  g = winter ? mix(g, white, snowy) : hills ? g : mix(g, vec3(0.70, 0.82, 0.48), snowy * 0.6);
  return clamp(mix(c, g, leaf), 0.0, 1.0);
}
vec3 dayRecolor(vec3 c, float v) {
  if (uDayRecolor == 1) return dayFoliage(c, v, false, 1.0);
  if (uDayRecolor == 2) return dayFoliage(c, v, true, 1.0);
  if (uDayRecolor == 3) return dayFoliage(c, v, false, 2.4);
  if (uDayRecolor == 4) {
    float l = dayLum(c);
    float lawn = smoothstep(0.02, 0.07, c.b - (c.r + c.g) * 0.5) * smoothstep(0.45, 0.6, l);
    return mix(c, mix(vec3(0.30, 0.42, 0.18), vec3(0.52, 0.64, 0.30), clamp((l - 0.55) / 0.4, 0.0, 1.0)), lawn);
  }
  if (uDayRecolor == 5) return vec3(clamp(0.45 + 0.9 * dayLum(c), 0.0, 1.0));
  return c;
}
`;
