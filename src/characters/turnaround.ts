import type { CharacterStage } from "./characterStage";
import { mmToFov } from "../live/photo";
import { savePicture, unmatte } from "../live/screenshot";

/**
 * A turnaround sheet: the chosen member from the front, ¾, the side, ¾ from behind and the back, side by side, as
 * character sheets are drawn. Each view is level and full body from one distance (CharacterStage.renderTurnaround),
 * so she's the same size in all five, through a long lens (100 mm) so the views are near flat. Her pose and motion
 * frame are as they are on the stage; the others on the stage, the background and the room are left out: a white
 * sheet, or a see-through one when View → Background is Transparent. The views are trimmed to her (the same rows in
 * all of them, each its own columns) and set a little apart.
 */

/** Azimuths round her (degrees, to the viewer's right as the View angles turn). */
export const TURNAROUND_VIEWS = [0, 45, 90, 135, 180];
const LENS_MM = 100;
/** Her height in the sheet at Size 1× (px). */
const FIGURE_H = 720;
/** Each view's render, around her: room to trim to (renderTurnaround frames her height to the view's). */
const RENDER_ASPECT = 0.7;
const RENDER_ROOM = 1.25;
/** The sheet's margin and the gap between views, of her height. */
const MARGIN = 0.05;
const GAP = 0.07;
/** A pixel counts as her (not her shadow's faint edge) from this alpha. */
const SOLID = 40;

export async function saveTurnaround(
  stage: CharacterStage,
  opts: { scale: number; transparent: boolean; fileName: string; onStatus: (msg: string) => void },
): Promise<boolean> {
  const figure = Math.round(FIGURE_H * Math.max(1, Math.min(4, opts.scale)));
  const h = Math.round(figure * RENDER_ROOM);
  const w = Math.round(h * RENDER_ASPECT);
  opts.onStatus("Drawing the turnaround…");
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  const views = stage.renderTurnaround(TURNAROUND_VIEWS, w, h, mmToFov(LENS_MM), RENDER_ROOM).map((v) => unmatte(v.black, v.white));
  if (!views.length) {
    opts.onStatus("Nothing to draw yet");
    return false;
  }
  // the rows she's in, in any view; then each view's columns within them
  let top = h, bottom = -1;
  for (const v of views) {
    for (let y = 0; y < h; y++) {
      for (let x = 0, i = y * w * 4 + 3; x < w; x++, i += 4) {
        if (v.data[i] < SOLID) continue;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
        break;
      }
    }
  }
  if (bottom < top) {
    opts.onStatus("Nothing to draw yet");
    return false;
  }
  const cols = views.map((v) => {
    let left = w, right = -1;
    for (let y = top; y <= bottom; y++) {
      for (let x = 0, i = (y * w) * 4 + 3; x < w; x++, i += 4) {
        if (v.data[i] < SOLID) continue;
        if (x < left) left = x;
        if (x > right) right = x;
      }
    }
    return right < left ? { left: 0, right: w - 1 } : { left, right };
  });
  const tall = bottom - top + 1;
  const margin = Math.round(tall * MARGIN);
  const gap = Math.round(tall * GAP);
  const sheet = document.createElement("canvas");
  sheet.width = 2 * margin + cols.reduce((sum, c) => sum + c.right - c.left + 1, 0) + gap * (views.length - 1);
  sheet.height = tall + 2 * margin;
  const pen = sheet.getContext("2d")!;
  if (!opts.transparent) {
    pen.fillStyle = "#ffffff";
    pen.fillRect(0, 0, sheet.width, sheet.height);
  }
  const tile = document.createElement("canvas");
  tile.width = w;
  tile.height = h;
  const tilePen = tile.getContext("2d")!;
  let x = margin;
  views.forEach((v, i) => {
    const c = cols[i];
    const cw = c.right - c.left + 1;
    tilePen.putImageData(v, 0, 0);
    // the rows she's in and the margin round them, and half the gap each side for her shadow's soft ends (what the
    // render has of them)
    const sy = Math.max(0, top - margin);
    const sh = Math.min(h, bottom + 1 + margin) - sy;
    const sx = Math.max(0, c.left - (gap >> 1));
    const sw = Math.min(w, c.right + 1 + (gap >> 1)) - sx;
    pen.drawImage(tile, sx, sy, sw, sh, x - (c.left - sx), sy - (top - margin), sw, sh);
    x += cw + gap;
  });
  const blob = await new Promise<Blob | null>((r) => sheet.toBlob(r, "image/png"));
  if (!blob) {
    opts.onStatus("Too large for this browser to save: try a smaller size");
    return false;
  }
  const res = await savePicture(blob, `${opts.fileName}-turnaround-${sheet.width}x${sheet.height}.png`);
  opts.onStatus(res === "cancelled" ? "Not saved." : `${res === "shared" ? "Shared" : "Saved"} a ${sheet.width} × ${sheet.height} px turnaround.`);
  return true;
}
