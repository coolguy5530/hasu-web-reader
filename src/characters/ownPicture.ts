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

/**
 * A picture file as the own background (a data URL), kept in the browser where it fits (`kept`; else for this visit
 * only). Rejects where the browser can't open the file.
 */
export async function keepOwnPicture(file: File): Promise<{ url: string; kept: boolean }> {
  const img = await createImageBitmap(file); // turned as its EXIF says (a phone's photo)
  const k = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.width * k));
  canvas.height = Math.max(1, Math.round(img.height * k));
  canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
  img.close();
  const url = canvas.toDataURL("image/jpeg", 0.9);
  try {
    localStorage.setItem(KEY, url);
    return { url, kept: true };
  } catch {
    return { url, kept: false }; // the browser's store is full: it stays for this visit
  }
}
