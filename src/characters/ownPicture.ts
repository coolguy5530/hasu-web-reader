/**
 * The background "own": a picture of the viewer's own behind the members (fan works, testers asked 2026-12-19). It's
 * kept in this browser only (localStorage, so a reload and the saved scenes keep it), shrunk to MAX_SIDE px on its
 * long side as a JPEG (a 1920 px one is about 0.3–0.6 MB of the browser's 5 MB, with the scenes' ~10 KB each). A link
 * says `bg=own`; opened where there's no picture of one's own, it shows the default background.
 */
export const OWN_BACKGROUND = "own";

const KEY = "characters:own-picture";
const MAX_SIDE = 1920;

export function ownPicture(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** A picture file's size as shown (its EXIF turn applied), read when it loads, before its pixels are decoded. */
function pictureSize(file: File): Promise<{ w: number; h: number }> {
  const url = URL.createObjectURL(file);
  const el = new Image();
  return new Promise<{ w: number; h: number }>((resolve, reject) => {
    el.onload = () => resolve({ w: el.naturalWidth, h: el.naturalHeight });
    el.onerror = () => reject(new Error("not a picture this browser can open"));
    el.src = url;
  }).finally(() => URL.revokeObjectURL(url));
}

/**
 * A picture file as the own background (a data URL), kept in the browser where it fits (`kept`; else for this visit
 * only). Rejects where the browser can't open the file.
 */
export async function keepOwnPicture(file: File): Promise<{ url: string; kept: boolean }> {
  // decoded straight to its kept size (#320: a 48 MP phone photo decoded whole is ~190 MB at once, on a page that may
  // already hold a room): its size first, from the file's header (an image element has it on load, turned as its EXIF
  // says, before any pixels are decoded), then one decode to MAX_SIDE on its long side, never larger than it is
  const size = await pictureSize(file);
  const k = Math.min(1, MAX_SIDE / Math.max(size.w, size.h));
  const w = Math.max(1, Math.round(size.w * k)), h = Math.max(1, Math.round(size.h * k));
  const img = await createImageBitmap(file, { resizeWidth: w, resizeHeight: h, resizeQuality: "high" });
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d")!.drawImage(img, 0, 0, w, h);
  img.close();
  const url = canvas.toDataURL("image/jpeg", 0.9);
  try {
    localStorage.setItem(KEY, url);
    return { url, kept: true };
  } catch {
    return { url, kept: false }; // the browser's store is full: it stays for this visit
  }
}
