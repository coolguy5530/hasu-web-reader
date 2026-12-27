import { useSyncExternalStore } from "react";
import type { PjskModelEntry } from "./engine/castSwap/castSwap";
import { costumeCode, costumeFromCode, type CastOverride } from "./live/wardrobe";
import { assetUrl, rewriteAssetUrls } from "./remoteAssets";

/**
 * The user's story cast, kept in localStorage: per Hasu character, either a Project Sekai model standing in
 * for her (src/engine/castSwap/castSwap.ts) or another Hasu costume to wear (the choreo viewer's cast editor,
 * src/live/wardrobe.ts: any member's costume, so another character in her place). One or the other.
 */
export interface CastState {
  /** Hasu character id (1031 Kaho, …) -> PJSK model id; missing = the original character */
  cast: Record<string, string>;
  /** Hasu character id -> the costume she wears instead of the script's (and whose head and hair, `head`) */
  wardrobe: Record<string, Outfit>;
}

/**
 * A story character's outfit override: the choreo viewer's CastOverride without the motion source: the costume she
 * wears, and the costume whose head and hair she wears (`head`, a graft: headGraft.ts), either or both.
 */
export type Outfit = Pick<CastOverride, "costume" | "head">;

// not the old /pjsk/ build's "hasu-reader.pjskCast", which saved every ?cast= link (the front page's stamp opened one until 2026-12-27)
const KEY = "hasu-reader.cast";
const listeners = new Set<() => void>();

/**
 * One character's part of `?cast=`: a PJSK model id (`01ichika`), or a costume code as in the choreo viewer's links
 * (wardrobe.ts: `319g1`), optionally with `+` and the code of the costume whose head and hair she wears (`+301d1`
 * alone keeps her outfit). A code is three digits, a letter and one or two digits; a model id is two digits and a name.
 */
function parseToken(token: string): { pjsk: string } | { outfit: Outfit } | null {
  const [code, headCode] = token.split(/[+ ]/); // a query string's "+" reads back as a space
  const costume = code ? costumeFromCode(code) : null;
  const head = headCode ? costumeFromCode(headCode) : null;
  if (costume || head) return { outfit: { ...(costume && { costume }), ...(head && { head }) } };
  return token ? { pjsk: token } : null;
}

/** An outfit's costume and head, if it has either (a saved entry may be anything). */
function wornOutfit(o: Partial<Outfit> | null | undefined): Outfit | null {
  const costume = typeof o?.costume === "string" ? o.costume : undefined;
  const head = typeof o?.head === "string" && o.head !== costume ? o.head : undefined;
  return costume || head ? { ...(costume && { costume }), ...(head && { head }) } : null;
}

const outfitToken = (o: Outfit) => `${o.costume ? costumeCode(o.costume) : ""}${o.head ? `+${costumeCode(o.head)}` : ""}`;

/** The cast as the `cast` parameter's value (empty for none). */
export function castParam(s: CastState): string {
  const ids = [...new Set([...Object.keys(s.cast), ...Object.keys(s.wardrobe)])].sort();
  return ids
    .map((id) => (s.wardrobe[id] ? `${id}:${outfitToken(s.wardrobe[id])}` : `${id}:${s.cast[id]}`))
    .join(",");
}

/**
 * `?cast=1031:01ichika,1032:319g1` sets the cast for this visit, for shareable links (a shared reader link;
 * the front page's Project SEKAI stamp opened one until 2026-12-27). Not saved, nor are changes made to it in that visit: a link's cast would otherwise
 * stay on every story read afterwards. The cast editor's choices are saved otherwise (the address bar, which the reader
 * keeps in step with the cast, then names the saved cast: reloading it isn't a link's).
 */
function fromUrl(): CastState | null {
  const params = new URLSearchParams(window.location.search);
  const spec = params.get("cast");
  if (spec === null) return null;
  const s: CastState = { cast: {}, wardrobe: {} };
  for (const pair of spec.split(",")) {
    const [id, value] = pair.split(":");
    const parsed = id && value ? parseToken(value) : null;
    if (!parsed) continue;
    if ("pjsk" in parsed) s.cast[id] = parsed.pjsk;
    else s.wardrobe[id] = parsed.outfit;
  }
  return s;
}

function loadSaved(): CastState {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (raw && typeof raw === "object" && raw.cast && typeof raw.cast === "object") {
      const wardrobe: Record<string, Outfit> = {};
      for (const [id, o] of Object.entries((raw.wardrobe ?? {}) as Record<string, Outfit>)) {
        const outfit = wornOutfit(o);
        if (outfit) wardrobe[id] = outfit;
      }
      return { cast: raw.cast, wardrobe };
    }
  } catch {
    // unreadable entry: start empty
  }
  return { cast: {}, wardrobe: {} };
}

const saved = loadSaved();
const linked = fromUrl();
/** This visit's cast came from a link (fromUrl): it and its changes aren't saved. */
const visitOnly = !!linked && castParam(linked) !== castParam(saved);
let state: CastState = visitOnly ? linked! : saved;

export function getCastState(): CastState {
  return state;
}

export function setCastState(update: (s: CastState) => CastState) {
  state = update(state);
  try {
    if (!visitOnly) localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // storage full or disabled: keep the in-memory state
  }
  for (const l of listeners) l();
}

/** Cast one character: a PJSK model, a Hasu outfit, or (null) back to herself. Either replaces the other. */
export function castCharacter(characterId: number, pick: { pjsk: string } | { outfit: Outfit } | null) {
  const id = String(characterId);
  setCastState((s) => {
    const cast = { ...s.cast };
    const wardrobe = { ...s.wardrobe };
    delete cast[id];
    delete wardrobe[id];
    if (pick && "pjsk" in pick) cast[id] = pick.pjsk;
    else if (pick) {
      const outfit = wornOutfit(pick.outfit);
      if (outfit) wardrobe[id] = outfit;
    }
    return { cast, wardrobe };
  });
}

/** Everyone back to herself. */
export function resetCast() {
  setCastState(() => ({ cast: {}, wardrobe: {} }));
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
