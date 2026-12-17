/**
 * Data saver on mobile data (docs/choreo-viewer-performance.md, section 3): a concert opened on a phone on mobile
 * data shows Practice, which downloads a fraction of the rest (no venue, no sub-bones; phones already load only the
 * costumes around the playhead, LiveStage.lowMemory). Only while nobody has picked a quality on the device.
 *
 * Android Chrome / Edge say what the connection is (`navigator.connection`); Safari and Firefox don't, so a phone
 * there is asked once.
 */

/** The answer, once given: "1" save data, "0" don't (also stored when a quality is picked by hand). */
export const DATA_SAVER_KEY = "live-viewer:data-saver";

type Connection = EventTarget & { type?: string; effectiveType?: string; saveData?: boolean };
const connection = () => (navigator as { connection?: Connection }).connection;

/** Mobile data (or the browser's own data saver, or a 2G/3G-speed link): true / false, or null when it can't tell. */
export function meteredConnection(): boolean | null {
  const c = connection();
  if (!c) return null;
  if (c.saveData) return true;
  if (c.type === undefined) return null; // desktop Chrome: a speed estimate, but not what the link is
  return c.type === "cellular" || c.effectiveType === "slow-2g" || c.effectiveType === "2g" || c.effectiveType === "3g";
}

/** Calls back when the connection changes (Wi-Fi ⇄ mobile data); returns the unsubscribe. */
export function onConnectionChange(cb: () => void): () => void {
  const c = connection();
  c?.addEventListener("change", cb);
  return () => c?.removeEventListener("change", cb);
}

/** On Wi-Fi now (what the "data saver off" notice can say), when the browser tells. */
export const onWifi = () => connection()?.type === "wifi";

/** A phone (not a tablet or a computer): who gets asked where the connection can't be read. */
export function isMobilePhone(): boolean {
  if (!matchMedia("(pointer: coarse)").matches) return false;
  const mobile = (navigator as { userAgentData?: { mobile?: boolean } }).userAgentData?.mobile;
  return mobile ?? /Mobi|iPhone|iPod/.test(navigator.userAgent);
}

export function loadDataSaverAnswer(): "1" | "0" | null {
  try {
    const v = localStorage.getItem(DATA_SAVER_KEY);
    return v === "1" || v === "0" ? v : null;
  } catch {
    return null; // storage unreadable or blocked
  }
}
