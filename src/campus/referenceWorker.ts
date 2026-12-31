/**
 * The reference's outdoor files' heavy work off the page's thread (referenceJobs.ts asks, referenceUnpack.ts does it):
 * one job at a time, so the first is ready soon instead of all at the end (image-worker.js). What comes back moves to
 * the page instead of being copied.
 */
import { floor, unpack, unpackLeaf, type FloorData, type Mip } from "./referenceUnpack";
import type { PackPart } from "./packCodec";

const JOBS = { unpack, unpackLeaf, floor } as const;
type Job = keyof typeof JOBS;

/** The buffers of a result, to move to the page. */
function moved(result: unknown): ArrayBuffer[] {
  if (result instanceof Map) return [...(result as Map<string, PackPart>).values()].flatMap((part) => Object.values(part).map((a) => a.data.buffer as ArrayBuffer));
  if (Array.isArray(result)) return (result as Mip[]).map((l) => l.data.buffer as ArrayBuffer);
  const f = result as FloorData;
  return [f.positions.buffer as ArrayBuffer, f.index.buffer as ArrayBuffer, f.twoSided.buffer as ArrayBuffer, ...f.roots];
}

let last: Promise<void> = Promise.resolve();
self.onmessage = ({ data: { id, job, args } }: MessageEvent<{ id: number; job: Job; args: unknown[] }>) => {
  last = last.then(async () => {
    try {
      const result = await (JOBS[job] as (...a: unknown[]) => unknown)(...args);
      // (a buffer listed twice can't move: the tree's index may share one with nothing else, but be safe)
      self.postMessage({ id, result }, { transfer: [...new Set(moved(result))] });
    } catch (e) {
      self.postMessage({ id, error: String((e as Error)?.message ?? e) });
    }
  });
};
