/**
 * How the game blinks a character away from a live stream: story mode's Tecotec.EmotionHandler (storyEmotion.ts), on
 * her EmotionData's BlinkData (`3d/emotions/emotion_<name>.json`). A live costume has no timer of its own (AutoBlink
 * blinks only on the stream's switch packets, faceTiming.ts switchBlink), so the character viewer, the costume picker's
 * preview and the campus walk put this on the live face rig's blink.
 */
import type { EmotionData } from "../engine/storyEmotion";
import { assetUrl } from "../remoteAssets";
import type { BlinkTiming } from "./faceTiming";

export { storyBlinkAt, type BlinkTiming } from "./faceTiming";

/** The emotion data's file name for a character (StageCanvas's emotionDataUrl names, 3d/emotions/). */
const EMOTION_NAME: Record<number, string> = {
  1021: "kozue", 1022: "tuzuri", 1023: "megumi", 1031: "kaho", 1032: "sayaka", 1033: "rurino",
  1041: "ginko", 1042: "kosuzu", 1043: "hime", 1051: "izumi", 1052: "ceras", 1053: "maika", 1054: "aoi",
};

const emotionCache = new Map<number, Promise<EmotionData | null>>();
/** A member's Tecotec.EmotionData, fetched once; null if she has none. */
export function loadEmotionData(cid: number): Promise<EmotionData | null> {
  let p = emotionCache.get(cid);
  if (!p) {
    const name = EMOTION_NAME[cid];
    p = !name
      ? Promise.resolve(null)
      : fetch(assetUrl(`/assets/3d/emotions/emotion_${name}.json`))
          .then((r) => (r.ok ? (r.json() as Promise<EmotionData>) : null))
          .catch(() => null);
    emotionCache.set(cid, p);
  }
  return p;
}

const timings = new Map<number, BlinkTiming | null>();
/** A member's blink timing for a frame: null while it loads or if she has none (her eyes stay open). */
export function blinkTimingOf(cid: number): BlinkTiming | null {
  if (!timings.has(cid)) {
    timings.set(cid, null);
    void loadEmotionData(cid).then((d) => timings.set(cid, d?.BlinkData ?? null));
  }
  return timings.get(cid) ?? null;
}
