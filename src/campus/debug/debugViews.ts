/**
 * The debug mode's views over the walk (docs/campus.md, "Debug mode"), drawn in CampusStage.debugLayer:
 * - collision: the walk's floor and walls (ground.ts), each triangle tinted by what it is to her: green floor (level
 *   enough to stand on, ground.ts LEVEL), orange wall; drawn over the scene, half see-through;
 * - paths: where each member met is headed (living.ts): her path's corners still to walk, in her colour, and a cross at
 *   her goal, seen through walls.
 */
import * as THREE from "three";
import { LEVEL, type Ground } from "../ground";
import type { Npc } from "../campusStage";
import { MEMBER_COLORS } from "../../live/memberColors";

/** Floor green, wall orange, each face shaded by its slope so the shapes read (flat normals from the screen's derivatives). */
function collisionMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { level: { value: LEVEL } },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform float level;
      varying vec3 vWorld;
      void main() {
        vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
        float up = abs(n.y);
        vec3 c = up >= level ? vec3(0.2, 0.95, 0.4) : vec3(1.0, 0.45, 0.1);
        gl_FragColor = vec4(c * (0.55 + 0.45 * up), 0.38);
      }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -4,
    toneMapped: false,
  });
}

const MAX_SEGMENTS = 4096;
const CROSS = 0.4;
/** The paths are drawn again this often (s): they change when a member turns a corner or gets a new goal. */
const PATHS_EVERY = 0.25;

export class DebugViews {
  private collisionMat = collisionMaterial();
  private collision: { ground: Ground; mesh: THREE.Group; off: () => void } | null = null;
  private paths: THREE.LineSegments;
  private pathsIn = 0;
  collisionOn = false;
  pathsOn = false;

  constructor(private layer: THREE.Group, private ground: () => Ground | null, private npcs: () => readonly Npc[]) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(MAX_SEGMENTS * 6), 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(MAX_SEGMENTS * 6), 3).setUsage(THREE.DynamicDrawUsage));
    this.paths = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true, toneMapped: false }));
    this.paths.frustumCulled = false;
    this.paths.renderOrder = 10;
    this.paths.visible = false;
    layer.add(this.paths);
  }

  /** Each frame, before the draw (CampusStage.debugFrame). */
  frame(dt: number) {
    // the collision view follows the walk's floor (a place changed, the story ground laid): the old one's mesh goes first,
    // before its geometry (the old floor's, disposed with it) would be uploaded again
    const g = this.collisionOn ? this.ground() : null;
    if (this.collision && this.collision.ground !== g) {
      this.layer.remove(this.collision.mesh);
      this.collision.off();
      this.collision = null;
    }
    if (g && !this.collision) {
      const mesh = g.drawn(this.collisionMat);
      this.layer.add(mesh);
      // (its floor freed between frames, a draw in between, the map's or a warm-up's, mustn't upload it again; a joined
      // floor's parts are freed one by one, and outlive it: its listeners go with it)
      const parts = mesh.children as THREE.Mesh[];
      const gone = () => {
        this.layer.remove(mesh);
        if (this.collision === shown) this.collision = null;
        off();
      };
      const off = () => {
        for (const part of parts) part.geometry.removeEventListener("dispose", gone);
      };
      const shown = { ground: g, mesh, off };
      this.collision = shown;
      for (const part of parts) {
        part.renderOrder = 5;
        part.geometry.addEventListener("dispose", gone);
      }
    }
    this.paths.visible = this.pathsOn;
    if (this.pathsOn && (this.pathsIn -= dt) <= 0) {
      this.pathsIn = PATHS_EVERY;
      this.drawPaths();
    }
  }

  private drawPaths() {
    const geo = this.paths.geometry;
    const pos = geo.getAttribute("position") as THREE.BufferAttribute;
    const col = geo.getAttribute("color") as THREE.BufferAttribute;
    const c = new THREE.Color();
    let n = 0;
    const seg = (ax: number, ay: number, az: number, bx: number, by: number, bz: number) => {
      if (n >= MAX_SEGMENTS) return;
      pos.setXYZ(n * 2, ax, ay, az);
      pos.setXYZ(n * 2 + 1, bx, by, bz);
      col.setXYZ(n * 2, c.r, c.g, c.b);
      col.setXYZ(n * 2 + 1, c.r, c.g, c.b);
      n++;
    };
    const lift = 0.15;
    for (const npc of this.npcs()) {
      const a = npc.agent;
      const at = npc.member?.position ?? npc.spot;
      if (!at || !a.slot) continue;
      c.set(MEMBER_COLORS[npc.data.cid] ?? "#ffffff");
      let [px, py, pz] = [at.x, at.y + lift, at.z];
      for (let i = a.corner; i < a.path.length; i++) {
        const q = a.path[i];
        seg(px, py, pz, q.x, q.y + lift, q.z);
        [px, py, pz] = [q.x, q.y + lift, q.z];
      }
      const { x, y, z } = a.goal;
      seg(x - CROSS, y + lift, z, x + CROSS, y + lift, z);
      seg(x, y + lift, z - CROSS, x, y + lift, z + CROSS);
      seg(x, y, z, x, y + 1.6, z);
    }
    geo.setDrawRange(0, n * 2);
    pos.needsUpdate = col.needsUpdate = true;
  }

  dispose() {
    if (this.collision) this.layer.remove(this.collision.mesh);
    this.collision = null;
    this.layer.remove(this.paths);
    this.paths.geometry.dispose();
    (this.paths.material as THREE.Material).dispose();
    this.collisionMat.dispose();
  }
}
