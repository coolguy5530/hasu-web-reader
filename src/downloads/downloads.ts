/**
 * Downloads in the installed app (docs/standalone-app.md, phase 0.5; docs/asset-server.md, "Downloads"): a story part or
 * a live fetched whole, ahead, so it plays without a network. As the game did (AssetDownloaderAdapter): the size first
 * (DownloadProgress, the files' bytes), a confirmation with it (TPopupConfirmMovieDownload), progress, and downloads
 * deleted after 14 days unopened (DeleteExpiredCachesAsync); the title menu's cache clear is Remove all.
 *
 * What a part or a live loads is its list in public/data/downloads/ (scripts/build_download_lists.py: bucket paths and
 * sizes; a costume's or prop's GLB as choices, one taken here by what the device draws). Its files go into the
 * downloads cache (format.ts), which the service worker answers from; a file the site already kept a copy of
 * (assetCache.ts) is copied, not downloaded again. Only where the worker runs (the installed app: src/app/pwa.ts) and
 * the files come from the signer.
 */
import { astcSupported } from "../engine/astcProbe";
import { ASSET_CACHE_NAME } from "../assetCache";
import { bucketKey, dataUrl, remoteBucket } from "../remoteAssets";
import { DOWNLOADED_KEYS, DOWNLOADS_CACHE, EXPIRE_MS, downloadId, isRecordUrl, recordUrl, toStored, type DownloadKind, type DownloadRecord } from "./format";
import { downloadSettings } from "./settings";

export type { DownloadKind, DownloadRecord };
/** files fetched at once */
const PARALLEL = 6;

interface ListJson {
  v: 1;
  files: [string, number][];
  /** a GLB's versions (plain, ASTC, ASTC lo + its top mips, ASTC at 256 px) or a background's (plain, ASTC) */
  choices: Partial<Record<"plain" | "astc" | "astcLo" | "astcSmall", [string, number][]>>[];
}

export interface PlannedFile {
  path: string;
  key: string;
  size: number;
}

export interface DownloadPlan {
  id: string;
  kind: DownloadKind;
  key: string;
  title: string;
  thumb?: string;
  group?: string;
  files: PlannedFile[];
  /** bytes still to fetch (files neither downloaded nor kept by the site) */
  bytes: number;
}

/** What a download shows on the Downloads tab, besides its title. */
export interface DownloadMeta {
  /** its picture, a bucket path (no /assets/) */
  thumb?: string;
  /** a story part's episode */
  group?: string;
}

/** Whether this page can download: the service worker answers it (the installed app) and files come from the signer. */
export function downloadsAvailable(): boolean {
  return remoteBucket() && typeof caches !== "undefined" && typeof CompressionStream !== "undefined" &&
    typeof navigator !== "undefined" && !!navigator.serviceWorker?.controller;
}

/** Once the service worker answers the page (it registers after load: src/app/pwa.ts). */
export function onDownloadsAvailable(cb: () => void): () => void {
  if (typeof navigator === "undefined" || !navigator.serviceWorker) return () => {};
  const sw = navigator.serviceWorker;
  sw.addEventListener("controllerchange", cb);
  return () => sw.removeEventListener("controllerchange", cb);
}

const listeners = new Set<() => void>();
/** Called when downloads change (here or in another tab of the app). */
export function onDownloadsChange(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("hasu-downloads") : null;
channel?.addEventListener("message", () => listeners.forEach((f) => f()));
function changed() {
  listeners.forEach((f) => f());
  channel?.postMessage("changed");
  // the worker's list of downloads, for what it adds while one plays (sw/sw.ts)
  navigator.serviceWorker?.controller?.postMessage({ type: "downloads-changed" });
}

const openDownloads = () => caches.open(DOWNLOADS_CACHE);

/** Every download's record. */
export async function listDownloads(): Promise<DownloadRecord[]> {
  if (typeof caches === "undefined") return [];
  const cache = await openDownloads();
  const out: DownloadRecord[] = [];
  for (const req of await cache.keys()) {
    if (!isRecordUrl(req.url)) continue;
    const r = await cache.match(req);
    if (r) out.push((await r.json()) as DownloadRecord);
  }
  return out;
}

async function writeRecord(cache: Cache, rec: DownloadRecord) {
  await cache.put(recordUrl(rec.id), new Response(JSON.stringify(rec), { headers: { "content-type": "application/json" } }));
}

/** What downloading this part or live would fetch, by its list (each GLB's version by the quality setting:
 * src/downloads/settings.ts), and how much of it isn't stored yet. */
export async function planDownload(kind: DownloadKind, key: string, title: string, meta: DownloadMeta = {}): Promise<DownloadPlan> {
  const res = await fetch(dataUrl(`downloads/${kind}/${key}.json`));
  if (!res.ok) throw new Error(`no download list for ${kind} ${key} (HTTP ${res.status})`);
  const list = (await res.json()) as ListJson;
  const astc = astcSupported();
  const small = downloadSettings().quality === "standard";
  const picked: [string, number][] = [...list.files];
  for (const c of list.choices) {
    const files = astc ? ((small && c.astcSmall) || (c.astcLo ?? c.astc ?? c.plain)) : (c.plain ?? c.astc ?? c.astcLo);
    if (files) picked.push(...files);
  }
  // its picture, for the Downloads tab offline (its size unknown: counted as nothing)
  if (meta.thumb && !picked.some(([p]) => p === meta.thumb)) picked.push([meta.thumb, 0]);
  const files = picked.map(([path, size]) => ({ path, key: bucketKey(path), size }));
  const [mine, site] = await Promise.all([openDownloads(), caches.open(ASSET_CACHE_NAME)]);
  let bytes = 0;
  await Promise.all(
    files.map(async (f) => {
      if (!(await mine.match(f.key)) && !(await site.match(f.key, { ignoreVary: true }))) bytes += f.size;
    })
  );
  return { id: downloadId(kind, key), kind, key, title, ...meta, files, bytes };
}

export interface DownloadProgress {
  /** bytes done of `total` (the plan's list sizes) */
  done: number;
  total: number;
}

const running = new Map<string, Promise<void>>();
/** Whether a download is running in this page. */
export const downloading = (id: string) => running.has(id);

/**
 * Fetch a plan's files into the downloads cache (copies of the site's kept files where it has them) and record it.
 * A file missing from the bucket (a 404) is left out; any other failure stops the download (its record stays
 * incomplete, and Download picks up where it stopped).
 */
export function runDownload(plan: DownloadPlan, onProgress: (p: DownloadProgress) => void, signal?: AbortSignal): Promise<void> {
  const already = running.get(plan.id);
  if (already) return already;
  const job = (async () => {
    void navigator.storage?.persist?.().catch(() => false);
    const [cache, site] = await Promise.all([openDownloads(), caches.open(ASSET_CACHE_NAME)]);
    // a finished download stays as it is; an unfinished one picks up where it stopped, keeping the files it has (another
    // download's removal must still see them as its)
    const before = (await listDownloads()).find((r) => r.id === plan.id);
    if (before?.complete) return;
    const now = Date.now();
    const rec: DownloadRecord = {
      id: plan.id,
      kind: plan.kind,
      title: plan.title,
      files: before?.files ?? [],
      bytes: before?.bytes ?? 0,
      savedAt: before?.savedAt ?? now,
      usedAt: now,
      complete: false,
      thumb: plan.thumb ?? before?.thumb,
      group: plan.group ?? before?.group,
    };
    await writeRecord(cache, rec);
    changed();
    const total = plan.files.reduce((n, f) => n + f.size, 0);
    let done = 0;
    const queue = [...plan.files];
    const got: string[] = [...rec.files];
    // one fetcher failing stops the others (with the caller's stop): the record is written once they've all let go
    const stop = new AbortController();
    const onStop = () => stop.abort();
    signal?.addEventListener("abort", onStop);
    if (signal?.aborted) stop.abort();
    const worker = async () => {
      for (let f = queue.shift(); f; f = queue.shift()) {
        if (stop.signal.aborted) throw new DOMException("aborted", "AbortError");
        if (!(await cache.match(f.key))) {
          const copy = await site.match(f.key, { ignoreVary: true });
          if (copy) await cache.put(f.key, copy);
          else {
            // past the site's own copies (a no-cache request isn't kept there) and the HTTP cache's stale entries
            const res = await fetch(f.key, { cache: "no-cache", signal: stop.signal });
            if (res.status === 404) {
              void res.body?.cancel();
              done += f.size;
              onProgress({ done, total });
              continue;
            }
            if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} for ${f.path}`);
            await cache.put(f.key, toStored(res, f.path));
          }
        }
        if (!got.includes(f.key)) got.push(f.key);
        done += f.size;
        onProgress({ done, total });
      }
    };
    const results = await Promise.allSettled(
      Array.from({ length: PARALLEL }, () =>
        worker().catch((e) => {
          stop.abort();
          throw e;
        })
      )
    );
    signal?.removeEventListener("abort", onStop);
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === "rejected").map((r) => r.reason as Error);
    if (failed.length) {
      // stopped (paused, cancelled, or a failure): the record lists what's in, so removing it removes those too
      rec.files = got;
      await writeRecord(cache, rec);
      changed();
      throw failed.find((e) => e?.name !== "AbortError") ?? failed[0];
    }
    // a part's scenario (the site's data/, not the bucket), under the address the worker keeps data/ by (no ?b=)
    if (plan.kind === "story") {
      const url = new URL(dataUrl(`scenarios/${plan.key}.json`), location.href);
      const res = await fetch(url, { cache: "no-cache", signal });
      if (!res.ok) throw new Error(`HTTP ${res.status} for the scenario of ${plan.key}`);
      url.searchParams.delete("b");
      await cache.put(url.href, res);
      if (!got.includes(url.href)) got.push(url.href);
    }
    rec.files = got;
    rec.bytes = total;
    rec.complete = true;
    await writeRecord(cache, rec);
    rememberKeys(await listDownloads());
    changed();
  })().finally(() => running.delete(plan.id));
  running.set(plan.id, job);
  return job;
}

/** Remove a download, and its files no other download shares. */
export async function removeDownload(id: string): Promise<void> {
  const cache = await openDownloads();
  const all = await listDownloads();
  const gone = all.find((r) => r.id === id);
  if (!gone) return;
  const kept = new Set(all.filter((r) => r.id !== id).flatMap((r) => r.files));
  await Promise.all(gone.files.filter((k) => !kept.has(k)).map((k) => cache.delete(k)));
  await cache.delete(recordUrl(id));
  rememberKeys(all.filter((r) => r.id !== id));
  changed();
}

/** Remove every download (the game's cache clear). */
export async function removeAllDownloads(): Promise<void> {
  await caches.delete(DOWNLOADS_CACHE);
  rememberKeys([]);
  changed();
}

/** A download was opened: its 14 days start again. Downloads unopened for 14 days are removed (the game's expiry). */
export async function touchDownload(kind: DownloadKind, key: string): Promise<void> {
  if (typeof caches === "undefined" || !(await caches.has(DOWNLOADS_CACHE))) return;
  const cache = await openDownloads();
  const now = Date.now();
  const all = await listDownloads();
  const id = downloadId(kind, key);
  const rec = all.find((r) => r.id === id);
  if (rec) {
    rec.usedAt = now;
    await writeRecord(cache, rec);
    changed(); // (the worker reads the records again before it adds to one: sw/sw.ts)
  }
  for (const r of all) if (r.id !== id && r.complete && now - r.usedAt > EXPIRE_MS) await removeDownload(r.id);
}

function rememberKeys(records: DownloadRecord[]) {
  try {
    localStorage.setItem(DOWNLOADED_KEYS, JSON.stringify(records.filter((r) => r.complete).flatMap((r) => r.files)));
  } catch {
    // storage full or blocked: the costume loaders pick by connection as before
  }
}

/** The bytes the downloads take, and the browser's estimate of what the site uses and may use. */
export async function downloadsSpace(): Promise<{ bytes: number; usage: number | null; quota: number | null }> {
  const all = await listDownloads();
  const est = await navigator.storage?.estimate?.().catch(() => undefined);
  return { bytes: all.reduce((n, r) => n + r.bytes, 0), usage: est?.usage ?? null, quota: est?.quota ?? null };
}

/** Megabytes, as the game's popup shows them (DownloadProgress.TotalMB: bytes / 1048576). */
export const formatMB = (bytes: number) => `${(bytes / 1048576).toFixed(1)} MB`;
/** A space on the device: megabytes, gigabytes from 1 GB (the storage bar). */
export const formatSize = (bytes: number) => (bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : formatMB(bytes));

/** Where a download plays: the reader at a part, the live viewer at a live. */
export const downloadHref = (kind: DownloadKind, key: string) =>
  kind === "story" ? `${import.meta.env.BASE_URL}?story=${encodeURIComponent(key)}` : `${import.meta.env.BASE_URL}live.html?live=${encodeURIComponent(key)}`;
