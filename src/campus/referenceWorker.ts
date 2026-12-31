/**
 * The campus walk's heavy work off the page's thread (referenceJobs.ts asks, referenceUnpack.ts does it):
 * one job at a time, so the first is ready soon instead of all at the end (image-worker.js). What comes back moves to
 * the page instead of being copied.
 */
import { floor, storyCuts, unpack, unpackLeaf } from "./referenceUnpack";

const JOBS = { unpack, unpackLeaf, floor, storyCuts } as const;
type Job = keyof typeof JOBS;

/** The buffers of a result (in its maps, arrays and objects), to move to the page. */
function moved(result: unknown, out: Set<ArrayBuffer> = new Set()): Set<ArrayBuffer> {
  if (result instanceof ArrayBuffer) out.add(result);
  else if (ArrayBuffer.isView(result)) out.add(result.buffer as ArrayBuffer);
  else if (result instanceof Map) for (const v of result.values()) moved(v, out);
  else if (Array.isArray(result)) for (const v of result) moved(v, out);
  else if (result && typeof result === "object") for (const v of Object.values(result)) moved(v, out);
  return out;
}

let last: Promise<void> = Promise.resolve();
self.onmessage = ({ data: { id, job, args } }: MessageEvent<{ id: number; job: Job; args: unknown[] }>) => {
  last = last.then(async () => {
    try {
      const result = await (JOBS[job] as (...a: unknown[]) => unknown)(...args);
      self.postMessage({ id, result }, { transfer: [...moved(result)] });
    } catch (e) {
      self.postMessage({ id, error: String((e as Error)?.message ?? e) });
    }
  });
};
