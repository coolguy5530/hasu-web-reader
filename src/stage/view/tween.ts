/** What the live's animations need of DOTween, as the client's copy works (its methods' RVAs, client 5.1.0). */

const clamp = (t: number) => Math.min(1, Math.max(0, t));

/** Ease.OutQuad: the game's default ease (DOTweenSettings.defaultEaseType 6) */
export const outQuad = (t: number): number => {
  t = clamp(t);
  return -t * (t - 2);
};
export const outExpo = (t: number): number => (t >= 1 ? 1 : 1 - 2 ** (-10 * Math.max(0, t)));

/** Ease.OutBack with DOTween's default overshoot */
export const outBack = (t: number): number => {
  t = clamp(t) - 1;
  return t * t * (2.70158 * t + 1.70158) + 1;
};

/**
 * Ease.InOutFlash with period 0 (Flash.EaseInOut 0x5168820, WeightedEase 0x516AAA8): there and back, each way eased in and
 * out, `flashes` ways in all. `t` is 0..1.
 */
export function inOutFlash(t: number, flashes: number): number {
  const at = clamp(t) * flashes;
  const way = Math.ceil(at);
  let u = at - (way - 1);
  if (way % 2 === 0) u = 1 - u;
  u *= 2;
  return Math.min(1, u < 1 ? 0.5 * u * u : -0.5 * ((u - 1) * (u - 3) - 1));
}

export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

type P3 = [number, number, number];

/**
 * DOJump / DOLocalJump with one jump (0x51315EC, 0x5131B6C): x and z straight, y up by `power` and down again on top of the
 * way to the end's height, the whole eased by the default ease. `t` is 0..1.
 */
export function jump(from: P3, to: P3, power: number, t: number): P3 {
  const q = outQuad(t);
  const up = outQuad(q < 0.5 ? q * 2 : 2 - q * 2);
  return [mix(from[0], to[0], q), from[1] + power * up + (to[1] - from[1]) * outQuad(q), mix(from[2], to[2], q)];
}
