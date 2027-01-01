import type { RecastConfig } from "recast-navigation";

/** The Unity walk's NavMesh agent and build (CampusNavMesh): radius, height, climb (m), slope (degrees), voxel (m), tile (voxels). */
export const AGENT = { radius: 0.3, height: 1.5, climb: 0.3, slope: 45, voxel: 0.25, tile: 64 };
/** recast's settings for the Unity walk's agent: a cell the voxel wide and half that high (Unity's voxel height). */
export function recastConfig(): Partial<RecastConfig> & { bounds?: [[number, number, number], [number, number, number]] } {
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
