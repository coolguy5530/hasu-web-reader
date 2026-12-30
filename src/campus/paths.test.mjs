// The members' navmesh settings (navmeshConfig.ts, paths.ts: the Unity walk's CampusNavMesh), on a made-up floor:
//   node --experimental-strip-types --test src/campus/paths.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { NavMeshQuery, init } from "recast-navigation";
import { generateTiledNavMesh } from "recast-navigation/generators";
import { AGENT, recastConfig } from "./navmeshConfig.ts";

/** A 40 m floor at y 0, a 1.2 m high wall across x = 0 from z −20 to 15 (a gap at its north end). */
function floor() {
  const positions = [], indices = [];
  const quad = (a, b, c, d) => {
    const i = positions.length / 3;
    positions.push(...a, ...b, ...c, ...d);
    indices.push(i, i + 1, i + 2, i, i + 2, i + 3); // (counter-clockwise from above: facing up)
  };
  quad([-20, 0, -20], [-20, 0, 20], [20, 0, 20], [20, 0, -20]);
  // the wall, both faces and its top
  quad([-0.1, 0, -20], [-0.1, 1.2, -20], [-0.1, 1.2, 15], [-0.1, 0, 15]);
  quad([0.1, 0, 15], [0.1, 1.2, 15], [0.1, 1.2, -20], [0.1, 0, -20]);
  quad([-0.1, 1.2, -20], [-0.1, 1.2, 15], [0.1, 1.2, 15], [0.1, 1.2, -20]);
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

test("the Unity walk's agent in recast's cells", () => {
  const c = recastConfig();
  assert.equal(c.cs, AGENT.voxel);
  assert.equal(c.ch, AGENT.voxel / 2);
  assert.equal(c.walkableRadius, 2); // 0.30 m in 0.25 m cells, rounded up
  assert.equal(c.walkableClimb, 2); // 0.30 m in 0.125 m cells, rounded down
  assert.equal(c.walkableHeight, 12); // 1.5 m
  assert.equal(c.tileSize, 64);
});

test("a path goes round a wall, not through it", async () => {
  await init();
  const { positions, indices } = floor();
  const { success, navMesh } = generateTiledNavMesh(positions, indices, recastConfig());
  assert.ok(success && navMesh);
  const q = new NavMeshQuery(navMesh);
  const r = q.computePath({ x: -5, y: 0, z: -10 }, { x: 5, y: 0, z: -10 });
  assert.ok(r.success, String(r.error?.name));
  // through the gap at the wall's north end (z > 15), its corners kept the agent's radius off the wall's end
  const north = Math.max(...r.path.map((p) => p.z));
  assert.ok(north > 15.2, `round the wall's end: ${north}`);
  const len = r.path.slice(1).reduce((a, p, i) => a + Math.hypot(p.x - r.path[i].x, p.z - r.path[i].z), 0);
  assert.ok(len > 50, `a 10 m line becomes ${len.toFixed(1)} m`);
  q.destroy();
  navMesh.destroy();
});
