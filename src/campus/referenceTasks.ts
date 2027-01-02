import * as THREE from "three";

/**
 * Work on the reference's outdoor files that must not hold up a frame (its viewer's `tasks.js`, the parts used here):
 * cut into slices of a few milliseconds, the browser free to draw and handle input between them, and pictures given to
 * the GPU one per task.
 */

/** Work per task (ms). */
const SLICE_MS = 6;
/** Between two looks at the GPU (ms). */
const POLL_MS = 8;
/** For a sign from the GPU (ms); see `late`. */
const PATIENCE_MS = 15000;
/** Of textures given to the GPU before it has to catch up (bytes). */
const BURST_BYTES = 6e6;

/** Nobody looks at the page: its timers wait a second or more then, and there are no frames to hold up. */
const hidden = () => globalThis.document?.hidden === true;
let channel: MessageChannel | null = null;
const called: (() => void)[] = [];
/** Lets the browser draw a frame and handle input before the work goes on. */
export const nextTask = () => new Promise<void>((r) => {
  if (!hidden()) return void setTimeout(r, 0);
  if (!channel) {
    channel = new MessageChannel();
    channel.port1.onmessage = () => called.shift()?.();
  }
  called.push(r);
  channel.port2.postMessage(null);
});

/** For a loop: `const rest = slices(); for (…) { work(); if (rest.due()) await rest.pause(); }`. */
export function slices(ms = SLICE_MS) {
  let start = performance.now();
  return {
    due: () => performance.now() - start > ms,
    async pause() {
      await nextTask();
      start = performance.now();
    },
  };
}

/** renderer -> a fence that gave no sign for PATIENCE_MS: until it does, nobody waits for a fence. */
const late = new WeakMap<THREE.WebGLRenderer, WebGLSync>();
/** Resolves once the GPU has done all that's been asked of it so far; gives up after PATIENCE_MS, in a hidden page, or when gone() says so. */
export async function caughtUp(renderer: THREE.WebGLRenderer, gone: () => boolean = () => false) {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const came = (f: WebGLSync) => gl.getSyncParameter(f, gl.SYNC_STATUS) !== gl.UNSIGNALED;
  const old = late.get(renderer);
  if (old && came(old)) {
    gl.deleteSync(old);
    late.delete(renderer);
  }
  const fence = late.has(renderer) ? null : gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0), end = performance.now() + PATIENCE_MS;
  gl.flush();
  let there = !fence;
  for (;;) {
    await (hidden() ? nextTask() : new Promise((r) => setTimeout(r, POLL_MS)));
    if (gone() || hidden() || (there ||= came(fence!))) break;
    if (performance.now() < end) continue;
    if (!late.has(renderer)) return void late.set(renderer, fence!);
    break;
  }
  if (fence) gl.deleteSync(fence);
}

/** A batch of vertex data given to the GPU per task: at most this many bytes or meshes. */
const BATCH_BYTES = 1e6, BATCH_MESHES = 32;
let nothing: { scene: THREE.Scene; camera: THREE.Camera; material: THREE.Material } | null = null;
/**
 * Moves the vertex data of `meshes` to the GPU, a batch per task (its viewer's `shaders.js` uploadVertices); three would
 * else do it for each in the frame that first draws it. Nothing is drawn. Resolves to whether all of it was done.
 */
export async function uploadVertices(renderer: THREE.WebGLRenderer, meshes: THREE.Mesh[], gone: () => boolean): Promise<boolean> {
  nothing ??= { scene: new THREE.Scene(), camera: new THREE.Camera(), material: new THREE.MeshBasicMaterial({ visible: false }) };
  const { scene, camera, material } = nothing, seen = new Set<unknown>();
  const lost = () => gone() || renderer.getContext().isContextLost();
  scene.matrixWorldAutoUpdate = false;
  for (let i = 0; i < meshes.length;) {
    const batch: THREE.Mesh[] = [];
    let bytes = 0;
    for (; i < meshes.length && batch.length < BATCH_MESHES && bytes < BATCH_BYTES; i++) {
      const o = meshes[i];
      if (!seen.has(o.geometry) || (o as THREE.InstancedMesh).isInstancedMesh) batch.push(o);
      seen.add(o.geometry);
      const im = o as THREE.InstancedMesh;
      for (const a of [...Object.values(o.geometry.attributes), im.instanceMatrix, im.instanceColor]) {
        if (a && !seen.has(a)) {
          seen.add(a);
          bytes += ((a as THREE.BufferAttribute).array as ArrayBufferView | undefined)?.byteLength ?? 0;
        }
      }
    }
    if (!batch.length) continue;
    await uploadTurn(renderer, bytes, lost);
    if (lost()) return false;
    const was = batch.map((o) => [o.material, o.visible, o.frustumCulled] as const), clears = renderer.autoClear;
    for (const o of batch) {
      o.material = material;
      o.visible = true;
      o.frustumCulled = false;
    }
    scene.children = batch;
    renderer.autoClear = false;
    try {
      renderer.render(scene, camera);
    } finally {
      scene.children = [];
      renderer.autoClear = clears;
      batch.forEach((o, k) => {
        [o.material, o.visible, o.frustumCulled] = was[k];
      });
    }
  }
  return true;
}

const lanes = new WeakMap<THREE.WebGLRenderer, { last: Promise<void>; bytes: number }>();
/**
 * Resolves when it's this texture's turn to be uploaded, which must then happen at once: one per task, whoever asks, and
 * after BURST_BYTES the GPU catches up first (an upload beyond what the browser holds for it makes the page wait).
 */
export function uploadTurn(renderer: THREE.WebGLRenderer, bytes: number, gone: () => boolean): Promise<void> {
  let lane = lanes.get(renderer);
  if (!lane) lanes.set(renderer, (lane = { last: Promise.resolve(), bytes: 0 }));
  const l = lane;
  return (l.last = l.last.then(async () => {
    await nextTask();
    if (l.bytes && l.bytes + bytes > BURST_BYTES) {
      await caughtUp(renderer, gone);
      l.bytes = 0;
    }
    l.bytes += bytes;
  }));
}
