/**
 * The costume catalog's loader (public/data/live_costumes.json), in its own module without three.js so the front page's
 * Project SEKAI tab can read it; wardrobe.ts re-exports it.
 */
import { dataUrl } from "../remoteAssets";
import type { CostumeCatalog } from "./wardrobe";

let catalogPromise: Promise<CostumeCatalog> | null = null;

export function loadCostumeCatalog(): Promise<CostumeCatalog> {
  catalogPromise ??= fetch(dataUrl("live_costumes.json")).then((r) => {
    if (!r.ok) throw new Error(`live_costumes.json: HTTP ${r.status}`);
    return r.json() as Promise<CostumeCatalog>;
  });
  catalogPromise.catch(() => (catalogPromise = null)); // retry on the next call
  return catalogPromise;
}
