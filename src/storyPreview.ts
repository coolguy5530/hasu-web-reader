import { useSyncExternalStore } from "react";
import type { PreviewSource } from "./live/costumePreview";

/**
 * The story reader's costume-picker preview source: the mounted StageCanvas lends its renderer and builds costumes the
 * way the stage does (its prepareCostumeScene), so the story's picker poses her in 3D like the choreo viewer's
 * (costumePreview.ts). Null while no stage is mounted; the picker then shows the costume's picture.
 */
let source: PreviewSource | null = null;
const listeners = new Set<() => void>();

export function setStoryPreviewSource(s: PreviewSource | null) {
  source = s;
  for (const l of listeners) l();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useStoryPreviewSource(): PreviewSource | null {
  return useSyncExternalStore(subscribe, () => source);
}
