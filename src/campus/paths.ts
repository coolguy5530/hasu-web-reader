import { NavMeshQuery, importNavMesh, init, type NavMesh, type RecastConfig } from "recast-navigation";
import type { Ground } from "./ground";

/**
 * The members' paths round the campus (the Unity walk's CampusNavMesh, the port's item 5): a navmesh built in the page
 * from the campus's own floor (Ground's triangles: stage 38's solid surfaces, as she walks on them) with the Unity walk's
 * agent, and its queries (the nearest walkable point, a path's corners). recast-navigation-js is Recast and Detour, the
 * library Unity's NavMesh is built on (MIT; chosen over a grid A* on 2026-12-30, the user's pick). It builds in a worker
 * (navmeshWorker.ts), so the page keeps drawing; until it's in, a path is a straight line (CampusLiving's fallback).
 */

/** The Unity walk's NavMesh agent and build (CampusNavMesh): radius, height, climb (m), slope (degrees), voxel (m), tile (voxels). */
export const AGENT = { radius: 0.3, height: 1.5, climb: 0.3, slope: 45, voxel: 0.25, tile: 64 };
/**
 * What the navmesh covers (m, the stage's space): the minimap's square (the walkable campus, from the track to the 2nd
 * music hall and the gate to the outdoor stage), 5 m wider each way. The far layer beyond it is low detail, nothing to
 * walk to.
 */
export const BOUNDS = { minX: -215, maxX: 215, minZ: -175, maxZ: 255 };

/** recast's settings for the Unity walk's agent: a cell the voxel wide and half that high (Unity's voxel height). */
export function recastConfig(): Partial<RecastConfig> {
  const cs = AGENT.voxel, ch = AGENT.voxel / 2;
  return {
    cs,
    ch,
    tileSize: AGENT.tile,
    walkableSlopeAngle: AGENT.slope,
    walkableHeight: Math.ceil(AGENT.height / ch),
    walkableClimb: Math.floor(AGENT.climb / ch),
    walkableRadius: Math.ceil(AGENT.radius / cs),
  };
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

  /** Start building from the campus's floor; `ready` resolves whether it built. */
  readonly ready: Promise<boolean>;

  constructor(ground: Ground) {
    this.ready = this.build(ground);
  }

  get isReady(): boolean {
    return this.query !== null;
  }

  private async build(ground: Ground): Promise<boolean> {
    const t0 = performance.now();
    try {
      const { positions, indices } = ground.triangles(BOUNDS);
      const triangles = indices.length / 3; // (the arrays go to the worker)
      const worker = new Worker(new URL("./navmeshWorker.ts", import.meta.url), { type: "module" });
      this.worker = worker;
      const [, reply] = await Promise.all([
        init(),
        new Promise<{ data?: Uint8Array; error?: string }>((resolve) => {
          worker.onmessage = (e) => resolve(e.data);
          worker.onerror = (e) => resolve({ error: e.message || "the worker failed" });
          worker.postMessage({ positions, indices, config: recastConfig() }, [positions.buffer, indices.buffer]);
        }),
      ]);
      worker.terminate();
      this.worker = null;
      if (this.disposed) return false;
      if (!reply.data) throw new Error(reply.error ?? "no navmesh");
      const { navMesh } = importNavMesh(reply.data);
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
    const { success, path } = this.query.computePath(start, end);
    if (!success || !path?.length) return null;
    const corners: Point[] = [];
    for (const p of path) if (!corners.length || dist2(p, corners[corners.length - 1]) > 0.0025) corners.push({ x: p.x, y: p.y, z: p.z });
    return corners.length ? corners : null;
  }

  dispose() {
    this.disposed = true;
    this.worker?.terminate();
    this.query?.destroy();
    this.navMesh?.destroy();
    this.query = this.navMesh = null;
  }
}
