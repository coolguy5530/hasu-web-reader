/**
 * C#'s number rules, as the 5.1.0 client compiles them (docs/school-idol-stage.md). Gauges and buffs are 32-bit floats
 * stored between steps, so every intermediate the game keeps in a float goes through `f`.
 */
export const f = Math.fround;

/** GameDefine.MilliSecToSec (0x3F1B46C) */
export const milliSecToSec = (ms: number) => f(f(ms) / 1000);

/** GameDefine.CeilAtFirstDecimalPlace (0x3F1B47C): up to the next whole number, unless the fraction is under 0.1 */
export function ceilAtFirstDecimalPlace(value: number): number {
  const whole = Math.trunc(value);
  return f(f(value) - f(whole)) < f(0.1) ? whole : Math.ceil(value);
}

/** Mathf.CeilToInt / (int) casts of an infinite value give int.MinValue */
export const INT_MIN = -2147483648;
export const ceilToInt = (v: number) => (v === Infinity ? INT_MIN : Math.ceil(v));
export const toInt = (v: number) => (v === Infinity ? INT_MIN : Math.trunc(v));

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
