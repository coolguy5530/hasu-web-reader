import { useSyncExternalStore } from "react";
import { astcSupported } from "../engine/astcProbe";

/**
 * The Downloads tab's settings (src/downloads/DownloadsScreen.tsx), kept on this device:
 * - **Smart Downloads**: a downloaded story part read to its end makes way for the next part (src/downloads/queue.ts
 *   smartAdvance). Off unless turned on.
 * - **Wi-Fi only**: downloads wait while the phone is on mobile data. Only where the browser says which it is
 *   (`navigator.connection.type`: Chrome on Android); elsewhere downloads run on any connection.
 * - **Quality**: Standard takes the costumes' and props' 256 px textures (`_astc_lo256.glb`, what the viewers start
 *   with on a slow connection: about a sixth of the size), High their full ones (`_astc_lo.glb` + `_astc_mip0.glb`).
 *   Only where the device draws ASTC textures: elsewhere there's one version to download.
 */
export interface DownloadSettings {
  smart: boolean;
  wifiOnly: boolean;
  quality: "standard" | "high";
}

const KEY = "hasu-downloads-v1.settings";
const DEFAULTS: DownloadSettings = { smart: false, wifiOnly: true, quality: "high" };

let current: DownloadSettings = read();
const listeners = new Set<() => void>();

function read(): DownloadSettings {
  try {
    return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<DownloadSettings>) };
  } catch {
    return DEFAULTS;
  }
}

export const downloadSettings = (): DownloadSettings => current;

export function setDownloadSettings(change: Partial<DownloadSettings>): void {
  current = { ...current, ...change };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // storage blocked: kept for this page
  }
  listeners.forEach((f) => f());
}

const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};
export const useDownloadSettings = () => useSyncExternalStore(subscribe, downloadSettings);
/** Called when a setting changes. */
export const onDownloadSettingsChange = subscribe;

interface NetworkInformation extends EventTarget {
  type?: string;
}
const connection = (): NetworkInformation | undefined => (navigator as Navigator & { connection?: NetworkInformation }).connection;

/** Whether this browser tells Wi-Fi from mobile data (Wi-Fi only means something here). */
export const knowsConnectionType = () => typeof connection()?.type === "string";
/** On mobile data now (as far as the browser says). */
export const onMobileData = () => connection()?.type === "cellular";
/** Called when the connection changes (Wi-Fi ↔ mobile data, offline ↔ online). */
export function onConnectionChange(f: () => void): () => void {
  const c = connection();
  c?.addEventListener("change", f);
  addEventListener("online", f);
  addEventListener("offline", f);
  return () => {
    c?.removeEventListener("change", f);
    removeEventListener("online", f);
    removeEventListener("offline", f);
  };
}

/** Whether the quality setting means something on this device (it draws ASTC textures). */
export const hasQualityChoice = () => astcSupported();
