/**
 * When the members' faces change and blink, as pure functions of time: the game's rules for a live costume on a stream
 * (Inspix.CharacterExpression.ExpressionManager on each expression packet; docs/live-viewer.md "Switch packets") and
 * for a character in story mode (Tecotec.EmotionHandler's blink timer; docs/story-reader.md "Expressions, blinking,
 * lip-sync"). face.ts draws them; no imports, so node's tests load it as it is (faceTiming.test.mjs).
 */

/** A member's expression packets, in time order (<live>/expressions.json, scripts/alst_export.py write_faces). */
export interface ExpressionTrack {
  t: number[];
  next: number[];
  last: number[];
  w: number[];
  switch: boolean[];
}

/** AutoExpression.ExpressionFadeTime_s: how long a switch packet's fade takes. */
const SWITCH_FADE_S = 0.11;
/** AutoBlink.CloseFadeTime_s and OpenFadeTime_s. */
const BLINK_CLOSE_S = 0.1;
const BLINK_OPEN_S = 0.1;
/** DOTween's default ease, which the game's DOTweenSettings (resources.assets) leaves at OutQuad. */
const outQuad = (k: number) => 1 - (1 - k) * (1 - k);
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/**
 * A packet at exactly 0 is mrs_export.py's state from before the archive video: the member's last packet from more than
 * 1 s earlier, put at 0 (with the switch flag it had until 2026-12-23, #467). The game played its fade and blink before
 * the video starts, so it starts neither, and no weight ramp runs from it. In the 143 files of 2026-12-23 every packet
 * at exactly 0 (122, 85 of them switches, all MRS) is one of these.
 */
const fromBefore = (tr: ExpressionTrack, i: number) => tr.t[i] === 0;

/** The last packet at or before t, or -1. */
function packetAt(tr: ExpressionTrack, t: number): number {
  if (tr.t.length === 0 || t < tr.t[0]) return -1;
  let lo = 0;
  let hi = tr.t.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (tr.t[mid] <= t) lo = mid;
    else hi = mid;
  }
  return tr.t[hi] <= t ? hi : lo;
}

/**
 * Expression crossfade at time t: { next, last, w } (weight of next), as ExpressionManager.UpdateExpression (5.1.0 RVA
 * 0x453B8F4) plays each packet: a switch packet (IsSwitchControl; its weight is always 0) restarts AutoExpression, a
 * 0.11 s OutQuad tween of the weight from 0 to 1; any other packet sets the weight it carries.
 */
export function expressionAt(tr: ExpressionTrack | undefined, t: number): { next: number; last: number; w: number } {
  const lo = tr ? packetAt(tr, t) : -1;
  if (!tr || lo < 0) return { next: 0, last: 0, w: 1 };
  if (tr.switch?.[lo]) {
    return { next: tr.next[lo], last: tr.last[lo], w: fromBefore(tr, lo) ? 1 : outQuad(clamp01((t - tr.t[lo]) / SWITCH_FADE_S)) };
  }
  let w = tr.w[lo];
  const n = lo + 1;
  // interpolate the weight ramp between consecutive updates of the same crossfade
  if (n < tr.t.length && !fromBefore(tr, lo) && !tr.switch?.[n] && tr.next[n] === tr.next[lo] && tr.last[n] === tr.last[lo] && tr.t[n] - tr.t[lo] < 1) {
    const k = (t - tr.t[lo]) / (tr.t[n] - tr.t[lo]);
    w = tr.w[lo] + (tr.w[n] - tr.w[lo]) * clamp01(k);
  }
  return { next: tr.next[lo], last: tr.last[lo], w: clamp01(w) };
}

/**
 * The blink at time t: ExpressionManager.UpdateExpression restarts AutoBlink on every switch packet whose two
 * expressions both allow blinking (ShouldBlink: ExpressionSettings.GetAbleBlink of each), and on nothing else, so a live
 * costume blinks only when the stream's operator switches her expression, or sends the one she has again (that is how
 * they blink a member). A packet that doesn't allow it leaves a running blink alone. The 2023 format (up to 2024-01-31)
 * has no flag but sends its switches as their own command, exported as switch packets (scripts/mrs_export.py
 * SWITCH_COMMAND). 0 = open, 1 = shut.
 */
export function switchBlink(tr: ExpressionTrack | undefined, t: number, ableBlink: (next: number, last: number) => boolean): number {
  if (!tr?.switch) return 0;
  for (let i = packetAt(tr, t); i >= 0 && t - tr.t[i] < BLINK_CLOSE_S + BLINK_OPEN_S; i--) {
    if (tr.switch[i] && !fromBefore(tr, i) && ableBlink(tr.next[i], tr.last[i])) return blinkWeight(t - tr.t[i]);
  }
  return 0;
}

/**
 * AutoBlink's sequence d seconds after it starts (SetupDoTween: a closing tween to 1, then an opening one to 0, each
 * 0.1 s at the default OutQuad), through BlinkController.CrossFadeBlink's AnimationCurve.EaseInOut(0, 0, 1, 1).
 */
function blinkWeight(d: number): number {
  if (d < 0 || d >= BLINK_CLOSE_S + BLINK_OPEN_S) return 0;
  return easeInOut(d < BLINK_CLOSE_S ? outQuad(d / BLINK_CLOSE_S) : 1 - outQuad((d - BLINK_CLOSE_S) / BLINK_OPEN_S));
}

/** Unity's AnimationCurve.EaseInOut(0, 0, 1, 1): flat tangents at both keys, a smoothstep. */
export const easeInOut = (x: number) => x * x * (3 - 2 * x);

/** The timings of a character's Tecotec.EmotionData.BlinkData (storyEmotion.ts EmotionData). */
export interface BlinkTiming {
  BlinkInterval: number;
  CloseTime: number;
  CloseStayTime: number;
  OpenFadeTime: number;
}

/**
 * EmotionHandler.ManagedUpdate's blink at time t on a clock that starts when she appears (its timer starts at 0): every
 * BlinkInterval seconds the eyelids close linearly over CloseTime, stay shut for CloseStayTime and snap open on the
 * first frame of OpenFadeTime; the interval's timer waits until that phase is over. 0 = open, 1 = shut. The game's
 * timer also stands still while her expression doesn't allow blinking (OverrideBlink) or is fading; here the phase
 * runs on, so a page that switches expressions can blink sooner after a switch than the game would.
 */
export function storyBlinkAt(b: BlinkTiming, t: number): number {
  const period = b.BlinkInterval + b.CloseTime + b.CloseStayTime + b.OpenFadeTime;
  if (!(period > 0) || t < 0) return 0;
  const d = (t % period) - b.BlinkInterval;
  if (d < 0) return 0;
  if (d < b.CloseTime) return d / b.CloseTime;
  return d < b.CloseTime + b.CloseStayTime ? 1 : 0;
}
