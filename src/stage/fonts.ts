/**
 * The game's own Rodin (FOT-RODINPRO-B and -EB, scripts/export_stage_fonts.py): each weight cut to the stage's characters, in a
 * Latin file and a Japanese one the browser fetches only for the characters on screen (unicode-range). Registered once when the page
 * starts; until a face comes, and for a character it lacks, Noto Sans JP draws.
 */
import { assetUrl } from "../remoteAssets";

const BASE = "/assets/live/idol-stage/fonts";
export const RODIN = "FOT-RodinPro";
/** the CSS font-family for the game's Rodin text, weight 700 (B) or 800 (EB) */
export const RODIN_FAMILY = `'${RODIN}', 'Noto Sans JP', sans-serif`;

let faces: Promise<void> | null = null;
/** the faces registered (they load when text needs them); a failed list leaves Noto Sans JP */
export function loadRodin(): Promise<void> {
  faces ??= fetch(assetUrl(`${BASE}/fonts.json`))
    .then((r) => (r.ok ? (r.json() as Promise<{ file: string; weight: number; range: string }[]>) : []))
    .then((list) => {
      for (const f of list) {
        document.fonts.add(new FontFace(RODIN, `url(${assetUrl(`${BASE}/${f.file}`)}) format("woff2")`, { weight: String(f.weight), unicodeRange: f.range, display: "swap" }));
      }
    })
    .catch((e) => console.warn("Rodin didn't load", e));
  return faces;
}
