import * as THREE from "three";
import type { LiveStage } from "./LiveStage";
import type { ShotStage } from "./captureStage";

/**
 * What captureStagePng draws: the live viewer's stage or the character viewer's. `matte` draws the frame over plain
 * black or white instead of the background (a see-through PNG is worked out from the two).
 */
export interface CaptureTarget {
  renderer: THREE.WebGLRenderer;
  camera: THREE.PerspectiveCamera;
  /** `tile`: one tile of a bigger picture (the view offset is the tile's): what's fitted to the screen stays as on screen. */
  renderOnce(opts?: { suppressBloom?: boolean; matte?: "black" | "white"; tile?: boolean }): void;
  resize(): void;
}

const MAX_SIDE = 16384;
const MAX_AREA = 120e6;

export interface ShotRegion {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ShotPlan {
  rect: DOMRect;
  r: ShotRegion;
  ss: number;
  out: number;
  width: number;
  height: number;
}

export const canCopyPng = (): boolean =>
  typeof navigator !== "undefined" &&
  !!navigator.clipboard?.write &&
  typeof ClipboardItem !== "undefined" &&
  typeof isSecureContext !== "undefined" &&
  isSecureContext;

export const prefersShareSheet = (): boolean => {
  try {
    return (
      typeof matchMedia !== "undefined" &&
      matchMedia("(pointer: coarse)").matches &&
      !!navigator.canShare &&
      navigator.canShare({ files: [new File([new Uint8Array(8)], "x.png", { type: "image/png" })] })
    );
  } catch {
    return false;
  }
};

export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function savePicture(blob: Blob, name: string): Promise<"shared" | "cancelled" | "downloaded"> {
  if (prefersShareSheet()) {
    try {
      await navigator.share({ files: [new File([blob], name, { type: blob.type || "image/png" })] });
      return "shared";
    } catch (error) {
      if ((error as { name?: string })?.name === "AbortError") return "cancelled";
      // NotAllowedError or unsupported -> fall back to download
    }
  }
  downloadBlob(blob, name);
  return "downloaded";
}

export function frameCrop(width: number, height: number, ratio: number): ShotRegion {
  const w = ratio > 0 ? Math.min(width, height * ratio) : width;
  const h = ratio > 0 ? Math.min(height, width / ratio) : height;
  return { x: (width - w) / 2, y: (height - h) / 2, w, h };
}

export function planShot(canvas: HTMLCanvasElement, region: ShotRegion | null, scale: number, ss: number): ShotPlan {
  const rect = canvas.getBoundingClientRect();
  const r = region ?? { x: 0, y: 0, w: Math.max(1, rect.width), h: Math.max(1, rect.height) };
  const clampedSs = Math.max(1, Math.min(4, Math.round(ss) || 1));
  let out = (window.devicePixelRatio || 1) * Math.max(1, Math.min(4, scale || 1));
  out = Math.min(out, MAX_SIDE / Math.max(1, r.w), MAX_SIDE / Math.max(1, r.h), Math.sqrt(MAX_AREA / Math.max(1, r.w * r.h)));
  return {
    rect,
    r,
    ss: clampedSs,
    out,
    width: Math.max(1, Math.floor(r.w * out)),
    height: Math.max(1, Math.floor(r.h * out)),
  };
}

/** Premultiplied-alpha box-filter downsample by integer factor `ss`. */
function shrink(src: ImageData, w: number, h: number, ss: number): ImageData {
  const ow = Math.floor(w / ss);
  const oh = Math.floor(h / ss);
  const dst = new ImageData(ow, oh);
  const s = src.data;
  const d = dst.data;
  const area = ss * ss;
  for (let oy = 0; oy < oh; oy++) {
    for (let ox = 0; ox < ow; ox++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let y = 0; y < ss; y++) {
        let i = ((oy * ss + y) * w + ox * ss) * 4;
        for (let x = 0; x < ss; x++, i += 4) {
          const al = s[i + 3];
          r += s[i] * al;
          g += s[i + 1] * al;
          b += s[i + 2] * al;
          a += al;
        }
      }
      const o = (oy * ow + ox) * 4;
      if (a > 0) {
        d[o] = r / a;
        d[o + 1] = g / a;
        d[o + 2] = b / a;
        d[o + 3] = a / area;
      }
    }
  }
  return dst;
}

/**
 * The picture with its background taken out, from the same frame drawn over black and over white: a pixel of
 * colour C and alpha a shows as aC over black and aC + (1 - a) over white, so a = 1 - (white - black) and C = black / a.
 */
export function unmatte(black: ImageData, white: ImageData): ImageData {
  const out = new ImageData(black.width, black.height);
  const b = black.data;
  const w = white.data;
  const d = out.data;
  for (let i = 0; i < d.length; i += 4) {
    const diff = (w[i] - b[i] + w[i + 1] - b[i + 1] + w[i + 2] - b[i + 2]) / 3;
    const a = Math.min(255, Math.max(0, 255 - diff));
    if (a <= 0) continue;
    const k = 255 / a;
    d[i] = Math.min(255, b[i] * k);
    d[i + 1] = Math.min(255, b[i + 1] * k);
    d[i + 2] = Math.min(255, b[i + 2] * k);
    d[i + 3] = a;
  }
  return out;
}

/**
 * Render the current stage view (or a CSS-pixel crop region) at `scale`× DPR with `ss`× supersampling
 * using tiled `camera.setViewOffset`, then save as PNG or copy to the clipboard.
 */
export async function captureStagePng(
  stage: CaptureTarget,
  opts: {
    region?: ShotRegion | null;
    scale: number;
    ss: number;
    copy?: boolean;
    /** No background: each tile drawn over black and over white, and the alpha worked out from the difference. */
    transparent?: boolean;
    fileName: string;
    onStatus?: (msg: string, isError?: boolean) => void;
    /** Drawn over the finished picture before it's saved (the character viewer's story line). */
    decorate?: (pen: CanvasRenderingContext2D, width: number, height: number) => void | Promise<void>;
  },
): Promise<boolean> {
  const { renderer, camera } = stage;
  const canvas = renderer.domElement;
  const p = planShot(canvas, opts.region ?? null, opts.scale, opts.ss);

  // Start clipboard write synchronously inside the click gesture with a pending PNG promise
  let copyTask: { resolve: (blob: Blob) => void; reject: (err: unknown) => void } | null = null;
  if (opts.copy && canCopyPng()) {
    const pngPromise = new Promise<Blob>((resolve, reject) => {
      copyTask = { resolve, reject };
    });
    navigator.clipboard
      .write([new ClipboardItem({ "image/png": pngPromise })])
      .then(() => opts.onStatus?.(`Copied a ${p.width} × ${p.height} px PNG to the clipboard.`))
      .catch((e) => opts.onStatus?.(`Could not copy to the clipboard: ${e instanceof Error ? e.message : String(e)}`, true));
  }
  const copyHandle = copyTask as { resolve: (blob: Blob) => void; reject: (err: unknown) => void } | null;

  opts.onStatus?.(`Rendering ${p.width} × ${p.height} px…`);
  await new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)));

  const ratio = renderer.getPixelRatio();
  const prevSize = renderer.getSize(new THREE.Vector2());
  const prevAspect = camera.aspect;
  const k = p.out * p.ss;
  const fullW = p.rect.width * k;
  const fullH = p.rect.height * k;
  const gl = renderer.getContext();
  const maxTile = Math.min(4096, renderer.capabilities.maxTextureSize, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
  const tile = Math.max(p.ss, Math.floor(maxTile / p.ss) * p.ss);
  const W = p.width * p.ss;
  const H = p.height * p.ss;
  const x0 = p.r.x * k;
  const y0 = p.r.y * k;
  const multiTile = W > tile || H > tile;

  const output = document.createElement("canvas");
  output.width = p.width;
  output.height = p.height;
  const pen = output.getContext("2d");
  if (!pen) {
    const err = new Error("2D canvas unavailable");
    copyHandle?.reject(err);
    opts.onStatus?.("Capture failed: 2D canvas unavailable", true);
    return false;
  }
  const scratch = p.ss > 1 || opts.transparent ? document.createElement("canvas").getContext("2d", { willReadFrequently: true }) : null;

  // a camera whose canvas is already a window onto a bigger frame (the character viewer's fan cam, fitted to what the
  // panels leave open): the tiles are windows onto that frame, so the picture is what the screen shows
  const v0 = camera.view?.enabled ? { ...camera.view } : null;
  const vs = v0 ? fullW / Math.max(1, v0.width) : 1;
  const frameW = v0 ? v0.fullWidth * vs : fullW;
  const frameH = v0 ? v0.fullHeight * vs : fullH;
  const fx0 = (v0 ? v0.offsetX * vs : 0) + x0;
  const fy0 = (v0 ? v0.offsetY * vs : 0) + y0;

  let failed: unknown = null;
  try {
    renderer.setPixelRatio(1);
    camera.aspect = frameW / Math.max(1, frameH);
    for (let ty = 0; ty < H; ty += tile) {
      for (let tx0 = 0; tx0 < W; tx0 += tile) {
        const w = Math.min(tile, W - tx0);
        const h = Math.min(tile, H - ty);
        renderer.setSize(w, h, false);
        camera.setViewOffset(frameW, frameH, fx0 + tx0, fy0 + ty, w, h);
        if (!scratch) {
          stage.renderOnce({ suppressBloom: multiTile, tile: multiTile });
          pen.drawImage(canvas, 0, 0, w, h, tx0, ty, w, h);
          continue;
        }
        scratch.canvas.width = w;
        scratch.canvas.height = h;
        const grab = (matte?: "black" | "white") => {
          stage.renderOnce({ suppressBloom: multiTile, matte, tile: multiTile });
          scratch.clearRect(0, 0, w, h);
          scratch.drawImage(canvas, 0, 0);
          return scratch.getImageData(0, 0, w, h);
        };
        const img = opts.transparent ? unmatte(grab("black"), grab("white")) : grab();
        pen.putImageData(p.ss > 1 ? shrink(img, w, h, p.ss) : img, Math.floor(tx0 / p.ss), Math.floor(ty / p.ss));
      }
    }
  } catch (err) {
    failed = err;
  } finally {
    if (v0) camera.setViewOffset(v0.fullWidth, v0.fullHeight, v0.offsetX, v0.offsetY, v0.width, v0.height);
    else camera.clearViewOffset();
    camera.aspect = prevAspect;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(ratio);
    renderer.setSize(prevSize.x, prevSize.y, false);
    stage.resize();
    stage.renderOnce();
  }

  if (!failed && opts.decorate) {
    try {
      await opts.decorate(pen, p.width, p.height);
    } catch (err) {
      failed = err;
    }
  }
  if (failed) {
    copyHandle?.reject(failed);
    opts.onStatus?.(`Capture failed: ${failed instanceof Error ? failed.message : String(failed)}`, true);
    return false;
  }

  const blob = await new Promise<Blob | null>((r) => output.toBlob(r, "image/png"));
  if (!blob) {
    copyHandle?.reject(new Error("Image too large to encode"));
    opts.onStatus?.("This image is too large for the browser to save. Try a smaller size.", true);
    return false;
  }
  if (copyHandle) {
    copyHandle.resolve(blob);
    return true;
  }
  const res = await savePicture(blob, `${opts.fileName}-${p.width}x${p.height}.png`);
  if (res === "shared") opts.onStatus?.(`Shared a ${p.width} × ${p.height} px PNG.`);
  else if (res === "cancelled") opts.onStatus?.("Not saved.");
  else opts.onStatus?.(`Saved a ${p.width} × ${p.height} px PNG.`);
  return true;
}

export interface ExpressionChoice {
  key: string;
  label: string;
}

const PREFERRED_EXPRESSIONS: { keys: string[]; label: string }[] = [
  { keys: ["expression_normal"], label: "Normal" },
  { keys: ["expression_smile", "expression_smile-02"], label: "Smile" },
  { keys: ["expression_laugh", "expression_happy"], label: "Laugh" },
  { keys: ["expression_wink-l", "expression_wink-r", "expression_wink"], label: "Wink" },
  { keys: ["expression_surprise", "expression_panic"], label: "Surprised" },
  { keys: ["expression_shy", "expression_trouble", "expression_sad"], label: "Shy" },
];

/** Pick up to 6 distinct expression clips available on this member's FaceRig. */
export function pickSixExpressions(availableKeys: string[]): ExpressionChoice[] {
  const avail = new Set(availableKeys);
  const picked: ExpressionChoice[] = [];
  const used = new Set<string>();
  for (const pref of PREFERRED_EXPRESSIONS) {
    const found = pref.keys.find((k) => avail.has(k) && !used.has(k));
    if (found) {
      picked.push({ key: found, label: pref.label });
      used.add(found);
    }
  }
  for (const k of availableKeys) {
    if (picked.length >= 6) break;
    if (used.has(k)) continue;
    used.add(k);
    const clean = k.replace(/^expression_/, "").replace(/[-_]/g, " ");
    picked.push({ key: k, label: clean.charAt(0).toUpperCase() + clean.slice(1) });
  }
  return picked;
}

export interface ExpressionTile {
  key: string;
  label: string;
  canvas: HTMLCanvasElement;
  dataUrl: string;
}

/** Render 6 expression tiles cropped to `crop` for one member, restoring her face immediately after. */
export function renderExpressionTiles(
  stage: LiveStage,
  cid: number,
  crop: ShotRegion,
  choices: ExpressionChoice[],
): ExpressionTile[] {
  const src = stage.renderer.domElement;
  const dx = src.width / Math.max(1, src.clientWidth);
  const dy = src.height / Math.max(1, src.clientHeight);
  const scale = Math.min(dx, dy, 1200 / Math.max(1, Math.max(crop.w, crop.h)));
  const tw = Math.max(1, Math.round(crop.w * scale));
  const th = Math.max(1, Math.round(crop.h * scale));
  try {
    return choices.map((ch) => {
      stage.setPhotoExpression(cid, ch.key);
      stage.renderOnce();
      const tile = document.createElement("canvas");
      tile.width = tw;
      tile.height = th;
      tile.getContext("2d")!.drawImage(src, crop.x * dx, crop.y * dy, crop.w * dx, crop.h * dy, 0, 0, tw, th);
      return { key: ch.key, label: ch.label, canvas: tile, dataUrl: tile.toDataURL("image/jpeg", 0.9) };
    });
  } finally {
    stage.setPhotoExpression(cid, null);
  }
}

/** Assemble expression tiles into a labeled 3×2 contact sheet canvas. */
export function buildContactSheet(tiles: ExpressionTile[]): HTMLCanvasElement {
  const { width, height } = tiles[0].canvas;
  const cols = Math.min(3, tiles.length);
  const rows = Math.ceil(tiles.length / cols);
  const labelH = Math.max(36, Math.round(height * 0.08));
  const sheet = document.createElement("canvas");
  sheet.width = width * cols;
  sheet.height = (height + labelH) * rows;
  const ctx = sheet.getContext("2d")!;
  ctx.fillStyle = "#0f172a";
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  ctx.fillStyle = "#f8fafc";
  ctx.font = `600 ${Math.max(16, Math.round(labelH * 0.52))}px system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  tiles.forEach((tile, i) => {
    const x = (i % cols) * width;
    const y = Math.floor(i / cols) * (height + labelH);
    ctx.drawImage(tile.canvas, x, y);
    ctx.fillText(tile.label, x + width / 2, y + height + labelH / 2, width - 16);
  });
  return sheet;
}
