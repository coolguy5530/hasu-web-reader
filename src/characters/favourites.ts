import { useSyncExternalStore } from "react";
import { countFail } from "./viewerReport";

/**
 * Favourites and saved looks, kept in the browser (localStorage) beside the saved scenes (scenes.ts).
 *
 * Favourites: the outfits (costume ids), story motions (`mot_00_30030`) and backgrounds (`story_bg_image_015`, or a
 * room as `room:03` / `room:139_courtyard`) starred in the viewer's windows, newest first, in one small JSON
 * (`characters:favourites`): ids only, about 30 bytes each, at most MAX_FAVOURITES of a kind (about 18 KB all full).
 *
 * Looks: one member's outfit (a worn key, with a grafted head's "+"), expression and story motion, re-applied to the
 * chosen member in one tap (`characters:looks`). No picture is stored: a look's tile is the outfit's own thumbnail
 * (live/costume-thumb/) and her face, so each look is about 150 bytes (a saved scene with its picture is about 10 KB).
 */

export type FavouriteKind = "outfit" | "motion" | "background";
type Favourites = Record<FavouriteKind, string[]>;

export interface SavedLook {
  id: string;
  /** The worn key (`3d_costume_…`, or `outfit+head`). */
  worn: string;
  expression: string | null;
  /** The story motion and whether from its @a (null: her standing pose). */
  motion: { id: string; intro: boolean } | null;
  saved: number;
}

const FAVOURITES = "characters:favourites";
const LOOKS = "characters:looks";
export const MAX_FAVOURITES = 200;
export const MAX_LOOKS = 30;

const read = (key: string): unknown => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null; // storage off, or what's there doesn't read back
  }
};

const write = (key: string, value: unknown): boolean => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    countFail("sceneSave"); // full or off, as a saved scene that doesn't fit
    return false;
  }
};

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

function loadFavourites(): Favourites {
  const v = (read(FAVOURITES) ?? {}) as Partial<Record<FavouriteKind, unknown>>;
  return { outfit: strings(v.outfit), motion: strings(v.motion), background: strings(v.background) };
}

function loadLooks(): SavedLook[] {
  const v = read(LOOKS);
  return Array.isArray(v)
    ? v.filter((l): l is SavedLook => !!l && typeof l.id === "string" && typeof l.worn === "string").slice(0, MAX_LOOKS)
    : [];
}

// one copy for the page, so every window's stars and the looks row change together
let favourites: Favourites = loadFavourites();
let looks: SavedLook[] = loadLooks();
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  // another tab of the viewer changed them
  const onStorage = (e: StorageEvent) => {
    if (e.key === FAVOURITES) favourites = loadFavourites();
    else if (e.key === LOOKS) looks = loadLooks();
    else return;
    fn();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("storage", onStorage);
  };
};
const changed = () => listeners.forEach((fn) => fn());

/** The starred ids of a kind (newest first), and a toggle; false where the browser wouldn't keep the change. */
export function useFavourites(kind: FavouriteKind): [ids: string[], toggle: (id: string) => boolean] {
  const ids = useSyncExternalStore(subscribe, () => favourites[kind]);
  return [ids, (id) => toggleFavourite(kind, id)];
}

export function toggleFavourite(kind: FavouriteKind, id: string): boolean {
  const list = favourites[kind];
  const next = list.includes(id) ? list.filter((x) => x !== id) : [id, ...list].slice(0, MAX_FAVOURITES);
  const all = { ...favourites, [kind]: next };
  if (!write(FAVOURITES, all)) return false;
  favourites = all;
  changed();
  return true;
}

/** The saved looks, newest first. */
export function useLooks(): SavedLook[] {
  return useSyncExternalStore(subscribe, () => looks);
}

/** Keeps a look (the same one again moves to the front); false where the browser refused. */
export function saveLook(look: Omit<SavedLook, "id" | "saved">): boolean {
  const same = (l: SavedLook) => l.worn === look.worn && l.expression === look.expression && l.motion?.id === look.motion?.id && l.motion?.intro === look.motion?.intro;
  const entry: SavedLook = { ...look, id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, saved: Date.now() };
  const next = [entry, ...looks.filter((l) => !same(l))].slice(0, MAX_LOOKS);
  if (!write(LOOKS, next)) return false;
  looks = next;
  changed();
  return true;
}

export function deleteLook(id: string): boolean {
  const next = looks.filter((l) => l.id !== id);
  if (!write(LOOKS, next)) return false;
  looks = next;
  changed();
  return true;
}
