/**
 * Builds the campus's navmesh off the page's thread (paths.ts): recast-navigation's tiled generator over the floor's
 * triangles, sent back serialized (exportNavMesh) for the page to import.
 */
import { exportNavMesh, type RecastConfig } from "recast-navigation";
import { generateTiledNavMesh } from "recast-navigation/generators";
import { initRecast } from "./recast";

self.onmessage = async (event: MessageEvent<{ positions: Float32Array; indices: Uint32Array; config: Partial<RecastConfig> }>) => {
  const t0 = performance.now();
  try {
    await initRecast();
    const { positions, indices, config } = event.data;
    const { success, navMesh } = generateTiledNavMesh(positions, indices, config);
    if (!success || !navMesh) throw new Error("the navmesh didn't build");
    const data = exportNavMesh(navMesh);
    navMesh.destroy();
    self.postMessage({ data, ms: performance.now() - t0 }, { transfer: [data.buffer] });
  } catch (e) {
    self.postMessage({ error: String(e) });
  }
};
