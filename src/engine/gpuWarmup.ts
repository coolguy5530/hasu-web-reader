/**
 * Get a model onto the GPU before it's drawn. three compiles a material's program and uploads its textures
 * the first time something using them is drawn, so a costume or venue showing up stalls that frame (~250 ms
 * for eight costumes, LiveStage's `warm`). As pjsk.cleista.cc's MV player does (mv-gpu-warmup.js,
 * mv-upload-ahead.js): compile the programs first (linked in parallel where the browser has
 * KHR_parallel_shader_compile, and only polled), then upload the textures a few per frame, so the page keeps
 * drawing meanwhile. Geometry buffers still upload on the first draw (three has no public call for them;
 * they're quick next to the textures).
 */
import type * as THREE from "three";
import { materialTextures, objectMaterials, texturesBytes } from "./perfInfo";

/** ms of texture uploads per frame by default: small, since playback goes on meanwhile */
export const UPLOAD_BUDGET_MS = 8;
/**
 * Estimated bytes of texture uploads per frame. WebGL returns from texImage2D before the GPU has the data
 * (Chrome queues it), so the time measured misses most of an upload: cap what goes into one frame as well.
 */
const UPLOAD_BUDGET_BYTES = 16 << 20;
/** Give up waiting on programs that never report ready (a lost context answers null forever). */
const COMPILE_TIMEOUT_MS = 10_000;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** The next animation frame, or 100 ms if none comes. */
const nextFrame = () =>
  new Promise<void>((resolve) => {
    const raf = requestAnimationFrame(() => {
      clearTimeout(timer);
      resolve();
    });
    const timer = setTimeout(() => {
      cancelAnimationFrame(raf);
      resolve();
    }, 100);
  });

/** Uploads run one warm-up at a time, so the budget holds per frame for the page, not per model. */
let uploads: Promise<void> = Promise.resolve();

export interface WarmUpOptions {
  /** True abandons the warm-up (the stage was disposed). */
  stop?: () => boolean;
  /** ms of uploads per frame, read as it goes (Infinity: all at once, e.g. behind a loading cover). */
  budgetMs?: () => number;
}

/**
 * Compile `root`'s programs as `targetScene` will draw them (its lights and fog; `root` needn't be in it yet)
 * and upload its textures. Never throws: whatever fails or is abandoned is done on the first draw instead.
 */
export async function warmUp(
  renderer: THREE.WebGLRenderer,
  root: THREE.Object3D,
  camera: THREE.Camera,
  targetScene: THREE.Scene,
  { stop = () => false, budgetMs = () => UPLOAD_BUDGET_MS }: WarmUpOptions = {},
): Promise<void> {
  const lost = () => stop() || renderer.getContext().isContextLost();
  if (lost()) return;
  // renderer.compile, then our own poll: compileAsync can't be stopped and polls forever if a program never
  // reports ready (a lost context), or throws from its timer once the renderer is disposed
  let pending: Set<THREE.Material>;
  try {
    pending = renderer.compile(root, camera, targetScene);
  } catch (e) {
    console.warn("[warm-up] compile:", e);
    pending = new Set();
  }
  const deadline = performance.now() + COMPILE_TIMEOUT_MS;
  while (pending.size && !lost() && performance.now() < deadline) {
    for (const mat of pending) {
      const program = (renderer.properties.get(mat) as { currentProgram?: { isReady(): boolean } }).currentProgram;
      if (!program || program.isReady()) pending.delete(mat);
    }
    if (pending.size) await sleep(10);
  }

  const textures = new Set<THREE.Texture>();
  root.traverse((o) => {
    for (const mat of objectMaterials(o)) for (const tex of materialTextures(mat)) textures.add(tex);
  });
  const run = uploads.then(async () => {
    let ms = 0;
    let bytes = 0;
    for (const tex of textures) {
      if (lost()) return;
      const start = performance.now();
      try {
        renderer.initTexture(tex);
      } catch {
        // uploaded on first use instead
      }
      ms += performance.now() - start;
      bytes += texturesBytes([tex]);
      // a hidden tab draws nothing, so there's no frame to keep (and its timers are throttled)
      const budget = budgetMs();
      if ((ms > budget || (bytes > UPLOAD_BUDGET_BYTES && budget !== Infinity)) && !document.hidden) {
        ms = bytes = 0;
        await nextFrame();
      }
    }
  });
  uploads = run.catch(() => undefined);
  await run;
}
