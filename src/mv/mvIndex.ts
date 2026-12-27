import { assetUrl, dataUrl } from "../remoteAssets";
import type { MvIndex } from "./MvList";

/**
 * The Project SEKAI MVs list (scripts/build_pjsk_mv_index.py): in the bucket, `pjsk/mv/index.json`, which the daily
 * ingest (scripts/pjsk_mv_ingest.py) rewrites when a new MV arrives, so the site needs no deploy for it. Revalidated on
 * each load (it's uploaded with no-cache); the copy built into the site (`data/pjsk_mv_index.json`) is the fallback.
 */
let pending: Promise<MvIndex> | null = null;

export function loadMvIndex(): Promise<MvIndex> {
  pending ??= fetch(assetUrl("/assets/pjsk/mv/index.json"), { cache: "no-cache" })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .catch(() => fetch(dataUrl("pjsk_mv_index.json")).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))))
    .then((d: MvIndex) => {
      if (!d?.units || !Array.isArray(d.mvs)) throw new Error("not an MV list");
      return d;
    })
    .catch((e) => {
      pending = null; // ask again next time
      throw e;
    });
  return pending;
}
