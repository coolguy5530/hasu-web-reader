/**
 * What the character viewer keeps in the browser (localStorage): the scene it was left on, to come back to, and the
 * scenes saved by name. A scene is a full link's query string (link.ts: every member, her outfit, motion, face and
 * place, the background, the clock and the view), so a saved scene opens as its link would.
 */

/** A saved scene: its name, its link's query string, a small picture of it and when it was saved (ms). */
export interface SavedScene {
  id: string;
  name: string;
  query: string;
  thumb: string | null;
  saved: number;
}

import { countFail } from "./viewerReport";

const LAST = "characters:last";
const SCENES = "characters:scenes";
/** The most scenes kept: each is about 10 KB with its picture, well inside the browser's 5 MB. */
export const MAX_SCENES = 40;

const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // storage off (a private window's settings)
  }
};

/** Writes, false where the browser refused (storage off or full). */
const write = (key: string, value: string | null): boolean => {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
};

/** The scene the viewer was left on (a query string, "?c=…"), if any. */
export const lastScene = (): string | null => read(LAST);
export const keepLastScene = (query: string) => write(LAST, query);
export const forgetLastScene = () => write(LAST, null);

export function savedScenes(): SavedScene[] {
  try {
    const list = JSON.parse(read(SCENES) ?? "[]");
    return Array.isArray(list) ? list.filter((s) => s && typeof s.query === "string" && typeof s.name === "string") : [];
  } catch {
    countFail("sceneLoad"); // the stored list doesn't read back
    return [];
  }
}

/** The list stored as it is, newest first; false where the browser refused. */
export function storeScenes(list: SavedScene[]): boolean {
  const ok = write(SCENES, JSON.stringify(list.slice(0, MAX_SCENES)));
  if (!ok) countFail("sceneSave");
  return ok;
}
