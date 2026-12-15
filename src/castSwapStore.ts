import { useSyncExternalStore } from "react";
import type { PjskModelEntry } from "./engine/castSwap/castSwap";
import { assetUrl, rewriteAssetUrls } from "./remoteAssets";

/**
 * The user's PJSK cast (which Project Sekai model stands in for which Hasu character), kept in
 * localStorage. See src/engine/castSwap/castSwap.ts.
 */
export interface CastState {
  /** Hasu character id (1031 Kaho, …) -> PJSK model id; missing = the original character */
  cast: Record<string, string>;
}

/** Fixed one-to-one casts, so every part uses the same stand-ins. Add members as parts need them. */
export const CAST_PRESETS: { name: string; state: CastState }[] = [
  {
    name: "Hasu × MORE MORE JUMP!",
    state: { cast: { "1031": "05minori", "1032": "06haruka", "1043": "07airi" } },
  },
];

// not the old /pjsk/ build's "hasu-reader.pjskCast", which saved every ?cast= link (the front page's stamp)
const KEY = "hasu-reader.cast";
const listeners = new Set<() => void>();
let state: CastState = load();

/**
 * `?cast=1031:01ichika,1032:11akito` sets the cast for this visit, for shareable links (the front page's Project
 * SEKAI stamp). Not saved: a link's cast would otherwise stay on every story read afterwards. The settings panel's
 * choices are saved.
 */
function fromUrl(): CastState | null {
  const params = new URLSearchParams(window.location.search);
  const spec = params.get("cast");
  if (spec === null) return null;
  const cast: Record<string, string> = {};
  for (const pair of spec.split(",")) {
    const [id, model] = pair.split(":");
    if (id && model) cast[id] = model;
  }
  return { cast };
}

function load(): CastState {
  const linked = fromUrl();
  if (linked) return linked;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (raw && typeof raw === "object" && raw.cast && typeof raw.cast === "object") {
      return { cast: raw.cast };
    }
  } catch {
    // unreadable entry: start empty
  }
  return { cast: {} };
}

export function getCastState(): CastState {
  return state;
}

export function setCastState(update: (s: CastState) => CastState) {
  state = update(state);
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // storage full or disabled: keep the in-memory state
  }
  for (const l of listeners) l();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useCastState(): CastState {
  return useSyncExternalStore(subscribe, getCastState);
}

let catalog: Promise<PjskModelEntry[]> | null = null;

/** The exported PJSK models (`/assets/pjsk/models.json`, written by scripts/export_pjsk_model.py). */
export function loadPjskCatalog(): Promise<PjskModelEntry[]> {
  catalog ??= fetch(assetUrl("/assets/pjsk/models.json"))
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then((entries: PjskModelEntry[]) => rewriteAssetUrls(entries))
    .catch((e) => {
      console.warn("[castSwap] models.json:", e);
      catalog = null; // ask again on the next cast
      return [];
    });
  return catalog;
}
