import { floor, storyCuts as cutHere, unpack, unpackLeaf, type FloorData, type Mip, type TypedPiece } from "./referenceUnpack";
import type { PackPart } from "./packCodec";

/**
 * The page's way to referenceWorker.ts (image-worker.js's page side): a few workers, each there only while it has work,
 * the job going to the least busy. Without module workers (or when one doesn't start, or stops answering) the page does
 * the work itself after all.
 */

/** A worker goes when it has had nothing to do for this long (ms). */
const IDLE_MS = 10000;
/** With work to do and no answer for this long (ms), something is wrong with it (a job takes up to a second or two). */
const SILENT_MS = 20000;

interface Waiting {
  ok: (v: unknown) => void;
  fail: (e: Error) => void;
  job: string;
  args: unknown[];
  /** Its arguments' buffers moved to the worker: it can't be run on the page after all (it fails instead). */
  moved?: boolean;
}

const HERE: Record<string, (...a: never[]) => unknown> = { unpack, unpackLeaf, floor, storyCuts: cutHere };
let broken = false;
let next = 0;

const here = async ({ ok, fail, job, args }: Waiting) => {
  try {
    ok(await (HERE[job] as (...a: unknown[]) => unknown)(...args));
  } catch (e) {
    fail(e as Error);
  }
};

function makeHelper() {
  const waiting = new Map<number, Waiting>();
  let worker: Worker | null = null;
  let idle: ReturnType<typeof setTimeout> | undefined, silent: ReturnType<typeof setTimeout> | undefined;
  function giveUp() {
    const left = [...waiting.values()];
    clearTimeout(silent);
    broken = true;
    worker?.terminate();
    worker = null;
    waiting.clear();
    for (const w of left) {
      if (w.moved) w.fail(new Error("the campus's worker failed with its arrays"));
      else void here(w);
    }
  }
  function expectAnswer() {
    clearTimeout(silent);
    if (waiting.size) silent = setTimeout(giveUp, SILENT_MS);
  }
  function start() {
    worker = new Worker(new URL("./referenceWorker.ts", import.meta.url), { type: "module", name: "campus-mirror" });
    worker.onmessage = ({ data: { id, result, error } }: MessageEvent<{ id: number; result?: unknown; error?: string }>) => {
      const w = waiting.get(id);
      waiting.delete(id);
      if (error === undefined) w?.ok(result);
      else w?.fail(new Error(error));
      expectAnswer();
      if (!waiting.size) {
        idle = setTimeout(() => {
          worker?.terminate();
          worker = null;
        }, IDLE_MS);
      }
    };
    worker.onerror = (e) => {
      e.preventDefault();
      giveUp();
    };
    worker.onmessageerror = () => giveUp();
  }
  function run(w: Waiting, transfer: Transferable[]) {
    clearTimeout(idle);
    if (!worker && !broken) {
      try {
        start();
      } catch {
        broken = true;
      }
    }
    if (broken || !worker) return void here(w);
    waiting.set(++next, w);
    if (waiting.size === 1) expectAnswer();
    w.moved = transfer.length > 0;
    worker.postMessage({ id: next, job: w.job, args: w.args }, transfer);
  }
  return {
    run,
    get busy() {
      return waiting.size;
    },
  };
}

const CORES = globalThis.navigator?.hardwareConcurrency ?? 2;
let helpers: ReturnType<typeof makeHelper>[] | null = null;

function run<T>(job: string, args: unknown[], transfer: Transferable[] = []): Promise<T> {
  helpers ??= Array.from({ length: CORES < 4 ? 1 : CORES < 8 ? 2 : 3 }, makeHelper);
  const helper = helpers.reduce((a, b) => (b.busy < a.busy ? b : a));
  return new Promise<T>((ok, fail) => helper.run({ ok: ok as (v: unknown) => void, fail, job, args }, transfer));
}

/** A pack as downloaded (moved to the worker): what readPack() makes of it, of the parts `ids` only. */
export const unpackParts = (buffer: ArrayBuffer, ids: readonly string[]) => run<Map<string, PackPart>>("unpack", [buffer, ids], [buffer]);
/** A leaf cut-out of width × height from its pack (moved): it and all its mipmaps. */
export const unpackLeafMips = (buffer: ArrayBuffer, id: string, width: number, height: number) => run<Mip[]>("unpackLeaf", [buffer, id, width, height], [buffer]);
/**
 * A floor in the walk's space with its tree (referenceUnpack.ts floor); `position` and `corners` are copied, unless `move`
 * (they're then the worker's: ground.ts buildOffPage's own merged arrays).
 */
export const floorOf = (position: Float32Array, corners: ArrayLike<number>, matrix: number[] | null, shift: [number, number, number], twoSided: boolean | Uint8Array, move = false) =>
  run<FloorData>("floor", [position, corners, matrix, shift, twoSided], move ? [position.buffer, ...(ArrayBuffer.isView(corners) ? [corners.buffer] : []), ...(typeof twoSided === "boolean" ? [] : [twoSided.buffer])] : []);

/** The story ground's cuts (storyGroundLook.ts cutGrounds) over typed pieces, which move to the worker. */
export function storyCuts(ask: { courtyard: Float64Array; steps: Float64Array; gate: { piece: TypedPiece; paving: boolean }[]; grass: TypedPiece[] }) {
  const buffers = new Set<ArrayBuffer>([ask.courtyard.buffer as ArrayBuffer, ask.steps.buffer as ArrayBuffer]);
  for (const p of [...ask.gate.map((g) => g.piece), ...ask.grass]) for (const a of [p.pos, p.nrm, p.uv0, p.uv1, p.col, p.ind]) if (a) buffers.add(a.buffer as ArrayBuffer);
  return run<ReturnType<typeof cutHere>>("storyCuts", [ask], [...buffers]);
}
