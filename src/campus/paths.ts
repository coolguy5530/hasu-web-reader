import { NavMeshQuery, importNavMesh, type NavMesh } from "recast-navigation";
import type { Ground } from "./ground";
import { initRecast } from "./recast";
import { recastConfig } from "./navmeshConfig";

/**
 * The members' paths round the campus (the Unity walk's CampusNavMesh, the port's item 5): a navmesh built in the page
 * from the campus's own floor (Ground's triangles: stage 38's solid surfaces, as she walks on them) with the Unity walk's
 * agent, and its queries (the nearest walkable point, a path's corners). recast-navigation-js is Recast and Detour, the
 * library Unity's NavMesh is built on (MIT; chosen over a grid A* on 2026-12-30, the user's pick). It builds in a worker
 * (navmeshWorker.ts), so the page keeps drawing; until it's in, a path is a straight line (CampusLiving's fallback).
 */

/** What the navmesh covers: the walkable campus (the stage gives the minimap's square) and this much round it (m). */
const MARGIN = 5;
/** The most polygons a path's corridor may cross (Detour's default 256 can stop a trip across the campus short). */
const MAX_PATH_POLYS = 4096;

/** A level box in the stage's space (m). */
export interface Area {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface Point {
  x: number;
  y: number;
  z: number;
}

const dist2 = (a: Point, b: Point) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2;

export class CampusPaths {
  private navMesh: NavMesh | null = null;
  private query: NavMeshQuery | null = null;
  private worker: Worker | null = null;
  private disposed = false;
  /** How long the build took (s; 0 until it's in). */
  buildSeconds = 0;

  /** The build's reply, while it's under way (dispose answers it: a terminated worker never does). */
  private reply: ((r: { data?: Uint8Array; error?: string }) => void) | null = null;

  /** Start building from the campus's floor within `area` (and MARGIN round it); `ready` resolves whether it built. */
  readonly ready: Promise<boolean>;

  constructor(ground: Ground, area: Area) {
    this.ready = this.build(ground, area);
  }

  get isReady(): boolean {
    return this.query !== null;
  }

  private async build(ground: Ground, area: Area): Promise<boolean> {
    const t0 = performance.now();
    try {
      const box = { minX: area.minX - MARGIN, maxX: area.maxX + MARGIN, minZ: area.minZ - MARGIN, maxZ: area.maxZ + MARGIN };
      const tris = await ground.trianglesInSlices(box, () => !this.disposed);
      if (!tris || this.disposed) return false;
      const { positions, indices } = tris;
      const triangles = indices.length / 3; // (the arrays go to the worker)
      // (the heightfield's box: the crop, from the floor's lowest to its highest within it)
      let minY = Infinity, maxY = -Infinity;
      for (let i = 1; i < positions.length; i += 3) [minY, maxY] = [Math.min(minY, positions[i]), Math.max(maxY, positions[i])];
      const config = { ...recastConfig(), bounds: [[box.minX, minY, box.minZ], [box.maxX, maxY, box.maxZ]] as [[number, number, number], [number, number, number]] };
      const worker = new Worker(new URL("./navmeshWorker.ts", import.meta.url), { type: "module" });
      this.worker = worker;
      const reply = new Promise<{ data?: Uint8Array; error?: string }>((resolve) => {
        this.reply = resolve;
        worker.onmessage = (e) => resolve(e.data);
        worker.onerror = (e) => resolve({ error: e.message || "the worker failed" });
        worker.postMessage({ positions, indices, config }, [positions.buffer, indices.buffer]);
      });
      const [, r] = await Promise.all([initRecast(), reply]).finally(() => {
        worker.terminate();
        this.worker = this.reply = null;
      });
      if (this.disposed) return false;
      if (!r.data) throw new Error(r.error ?? "no navmesh");
      const { navMesh } = importNavMesh(r.data);
      this.navMesh = navMesh;
      this.query = new NavMeshQuery(navMesh);
      this.buildSeconds = (performance.now() - t0) / 1000;
      console.info(`[campus] the members' navmesh: ${triangles} triangles in ${this.buildSeconds.toFixed(1)} s`);
      return true;
    } catch (e) {
      // (members walk in straight lines, as the Unity walk does without its NavMesh)
      console.warn("[campus] no navmesh for the members' paths:", e);
      return false;
    }
  }

  /** The nearest walkable point to `at` within `maxDist` (m; CampusNavMesh.SampleFloor), or null. */
  sampleFloor(at: Point, maxDist = 6): Point | null {
    if (!this.query) return null;
    const r = this.query.findClosestPoint(at, { halfExtents: { x: maxDist, y: maxDist, z: maxDist } });
    if (!r.success || !r.polyRef) return null;
    return dist2(r.point, at) <= maxDist * maxDist ? { x: r.point.x, y: r.point.y, z: r.point.z } : null;
  }

  /**
   * A path's corners from `from` to `to` (CampusNavMesh.TryFindPath): both ends put on the navmesh (within 6 and 8 m),
   * corners closer than 5 cm merged; null where there's no navmesh or no path (a partial path that gets somewhere is
   * kept). The caller falls back to a straight line.
   */
  findPath(from: Point, to: Point): Point[] | null {
    if (!this.query) return null;
    const start = this.sampleFloor(from, 6), end = this.sampleFloor(to, 8);
    if (!start || !end) return null;
    const { success, path } = this.query.computePath(start, end, { maxPathPolys: MAX_PATH_POLYS });
    if (!success || !path?.length) return null;
    const corners: Point[] = [];
    for (const p of path) if (!corners.length || dist2(p, corners[corners.length - 1]) > 0.0025) corners.push({ x: p.x, y: p.y, z: p.z });
    return corners.length ? corners : null;
  }

  dispose() {
    this.disposed = true;
    this.worker?.terminate();
    this.reply?.({ error: "gone" }); // (`ready` answers false)
    this.query?.destroy();
    this.navMesh?.destroy();
    this.query = this.navMesh = null;
  }
}
