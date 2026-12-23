/**
 * How the game blinks a character away from a live stream: story mode's Tecotec.EmotionHandler (storyEmotion.ts), on
 * her EmotionData's BlinkData (`3d/emotions/emotion_<name>.json`). A live costume has no timer of its own (AutoBlink
 * blinks only on the stream's switch packets, faceTiming.ts switchBlink), so the character viewer and the costume picker's
 * preview put this on the live face rig's blink (the beta's campus walk is to move over to it from the old schedule).
 */
import type { EmotionData } from "../engine/storyEmotion";
import { assetUrl } from "../remoteAssets";
import { emotionDataUrl } from "../storyWardrobe";
import type { BlinkTiming } from "./faceTiming";

export { storyBlinkAt, type BlinkTiming } from "./faceTiming";

/**
 * The live costumes' characters that storyWardrobe.ts's emotion data (the story cast editor's faces) leaves out:
 * Sachi and Hiromi wear live costumes too (live_costumes.json), and their EmotionData is exported.
 */
const LIVE_ONLY: Record<number, string> = { 9007: "emotion_sachi", 9011: "emotion_hiromi" };
const emotionUrl = (cid: number) =>
  emotionDataUrl(cid) ?? (LIVE_ONLY[cid] ? assetUrl(`/assets/3d/emotions/${LIVE_ONLY[cid]}.json`) : null);

const emotionCache = new Map<number, Promise<EmotionData | null>>();
/** A member's Tecotec.EmotionData, fetched once; null if she has none. */
export function loadEmotionData(cid: number): Promise<EmotionData | null> {
  let p = emotionCache.get(cid);
  if (!p) {
    const url = emotionUrl(cid);
    p = !url
      ? Promise.resolve(null)
      : fetch(url)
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
