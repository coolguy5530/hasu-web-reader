/**
 * The stage's fonts. The game's own Rodin (FOT-RODINPRO-B and -EB, scripts/export_stage_fonts.py): each weight cut to the stage's
 * characters, in a Latin file and a Japanese one the browser fetches only for the characters on screen (unicode-range), registered
 * once when the page starts; until a face comes, and for a character it lacks, Noto Sans JP draws. And the web's fonts for the rest
 * the screens name (Noto Sans JP, Poppins, Mochiy Pop P One, from stage.html's Google Fonts).
 */
import { assetUrl } from "../remoteAssets";

const BASE = "/assets/live/idol-stage/fonts";
export const RODIN = "FOT-RodinPro";
const RODIN_FAMILY = `'${RODIN}', 'Noto Sans JP', sans-serif`;
const NOTO = "'Noto Sans JP', sans-serif";
const POPPINS = "Poppins, 'Noto Sans JP', sans-serif";

/** the screens' fonts by the names the game gives them (a TMP font asset's; a legacy Text's Font name + " SDF"): CSS family, weight */
export const SCREEN_FONTS: Record<string, { family: string; weight: number }> = {
  "FOT-RODINPRO-B SDF": { family: RODIN_FAMILY, weight: 700 },
  "FOT-RODINPRO-EB SDF": { family: RODIN_FAMILY, weight: 800 },
  "NotoSansJP-Regular SDF": { family: NOTO, weight: 400 },
  "NotoSansJP-Medium SDF": { family: NOTO, weight: 500 },
  "NotoSansJP-Bold SDF": { family: NOTO, weight: 700 },
  "Poppins-Light SDF": { family: POPPINS, weight: 300 },
  "Poppins-Regular SDF": { family: POPPINS, weight: 400 },
  "Poppins-Medium SDF": { family: POPPINS, weight: 500 },
  "Poppins-SemiBold SDF": { family: POPPINS, weight: 600 },
  "MochiyPopPOne-Regular SDF": { family: "'Mochiy Pop P One', 'Noto Sans JP', sans-serif", weight: 400 },
};
/** the game's Rodin text in CSS, weight 800 (EB) or 700 (B) */
export const RODIN_CSS = { fontFamily: RODIN_FAMILY, fontWeight: 800 } as const;

let faces: Promise<void> | null = null;
/** the faces registered (they load when text needs them); a failed list leaves Noto Sans JP, and the next call asks again */
export function loadRodin(): Promise<void> {
  faces ??= fetch(assetUrl(`${BASE}/fonts.json`))
    .then((r) => {
      if (!r.ok) throw new Error(`fonts.json: ${r.status}`);
      return r.json() as Promise<{ file: string; weight: number; range: string }[]>;
    })
    .then((list) => {
      for (const f of list) {
        document.fonts.add(new FontFace(RODIN, `url(${assetUrl(`${BASE}/${f.file}`)}) format("woff2")`, { weight: String(f.weight), unicodeRange: f.range, display: "swap" }));
      }
    })
    .catch((e) => {
      faces = null;
      console.warn("Rodin didn't load", e);
    });
  return faces;
}

/** loadRodin, waited for at most `ms`: a slow list mustn't hold a screen back (its text then draws in Noto Sans JP) */
export const rodinReady = (ms = 8000) => Promise.race([loadRodin(), new Promise<void>((done) => setTimeout(done, ms))]);

const listeners = new Set<() => void>();
let listening = false;
/** `on` each time a Rodin face finishes loading (one listener on the page, not one a label) */
export function onRodinLoad(on: () => void): () => void {
  if (!listening) {
    listening = true;
    document.fonts.addEventListener("loadingdone", (e) => {
      if ((e as FontFaceSetLoadEvent).fontfaces.some((f) => f.family.replace(/["']/g, "") === RODIN)) for (const l of listeners) l();
    });
  }
  listeners.add(on);
  return () => void listeners.delete(on);
}
