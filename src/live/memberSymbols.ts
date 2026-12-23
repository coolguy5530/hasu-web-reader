/**
 * Official Hasunosora member symbol icons exported from the game's `charasymbol` bundle
 * (`scripts/export_live_charasymbols.py` -> `live/ui/symbol/icon_charasymbol_<id>.webp`).
 *
 * Drawn by karaokeCanvas.ts (2D Canvas drawImage + offline MP4 export) and by every member badge
 * (src/components/MemberBadge.tsx).
 */
import { assetUrl } from "../remoteAssets";

/** Character IDs that have an official `icon_charasymbol_<id>.webp` in the game dump. */
export const SYMBOL_CHARACTER_IDS = new Set([
  1021, 1022, 1023, 1031, 1032, 1033, 1041, 1042, 1043, 1051, 1052,
]);

/** Members the game made no symbol for, shown by their member-profile portrait's face instead
 * (`scripts/export_live_charasymbols.py` FACES -> `live/ui/symbol/face_<id>.webp`): Sachi. */
export const FACE_CHARACTER_IDS = new Set([1011]);

export function memberSymbolUrl(characterId: number): string | null {
  if (FACE_CHARACTER_IDS.has(characterId)) return assetUrl(`/assets/live/ui/symbol/face_${characterId}.webp`);
  if (!SYMBOL_CHARACTER_IDS.has(characterId)) return null;
  return assetUrl(`/assets/live/ui/symbol/icon_charasymbol_${characterId}.webp`);
}

type CacheEntry = {
  img: HTMLImageElement;
  status: "loading" | "ready" | "error";
  listeners: Set<() => void>;
};

const imageCache = new Map<number, CacheEntry>();

function ensureEntry(characterId: number): CacheEntry | null {
  if (typeof Image === "undefined") return null;
  const existing = imageCache.get(characterId);
  if (existing) return existing;
  const url = memberSymbolUrl(characterId);
  if (!url) return null;

  const img = new Image();
  img.crossOrigin = "anonymous";
  const entry: CacheEntry = { img, status: "loading", listeners: new Set() };
  imageCache.set(characterId, entry);

  const notify = () => {
    for (const fn of entry.listeners) fn();
    entry.listeners.clear();
  };
  img.onload = () => {
    entry.status = "ready";
    notify();
  };
  img.onerror = () => {
    entry.status = "error";
    notify();
  };
  img.src = url;
  return entry;
}

/**
 * Return the decoded `HTMLImageElement` for a member's official icon if ready, or trigger a
 * one-shot `onLoad` callback once it finishes loading (returning null in the meantime so the
 * caller can draw a crisp colour dot fallback without blocking a frame).
 */
export function getMemberSymbolImage(characterId: number, onLoad?: () => void): HTMLImageElement | null {
  const entry = ensureEntry(characterId);
  if (!entry) return null;
  if (entry.status === "ready") return entry.img;
  if (entry.status === "loading" && onLoad) entry.listeners.add(onLoad);
  return null;
}

/** Preload all needed official member icons (used before offline MP4 export). */
export async function preloadMemberSymbols(characterIds: Iterable<number>): Promise<void> {
  const waits: Promise<void>[] = [];
  for (const cid of new Set(characterIds)) {
    const entry = ensureEntry(cid);
    if (!entry || entry.status !== "loading") continue;
    waits.push(new Promise<void>((resolve) => entry.listeners.add(resolve)));
  }
  await Promise.all(waits);
}
