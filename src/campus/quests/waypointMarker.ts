import * as THREE from "three";

/**
 * The quest's marker in the world (M8 PR 3; composed, its row in docs/data-not-from-the-dump.md): a column of light over
 * the next door or campus spot, a ring on the floor round it and a diamond bobbing over it, in the walk's pink (the
 * minimap's arrow). The game has no quest markers. The diamond is drawn over everything, so it shows the way through a
 * building; the column and ring sit in the scene. Unlit, so the hour's light doesn't change it.
 */

const PINK = new THREE.Color("#ea6a9e");
/** The column's height and radius, the ring's radii, the diamond's height over the floor (m). */
const COLUMN_H = 7;
const COLUMN_R = 0.32;
const RING = [0.45, 0.6] as const;
const DIAMOND_Y = 2.6;

/** The column fading upwards: a 1×32 alpha ramp. */
function fadeTexture(): THREE.DataTexture {
  const n = 32, data = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const a = Math.round(255 * Math.pow(1 - i / (n - 1), 1.6));
    data.set([255, 255, 255, a], i * 4);
  }
  const t = new THREE.DataTexture(data, 1, n);
  t.needsUpdate = true;
  return t;
}

export class WaypointMarker {
  readonly object = new THREE.Group();
  private readonly diamond: THREE.Mesh;
  private readonly disposables: { dispose(): void }[] = [];

  constructor() {
    this.object.name = "quest_waypoint";
    this.object.visible = false;
    const fade = fadeTexture();
    const columnMat = new THREE.MeshBasicMaterial({
      color: PINK, alphaMap: fade, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const columnGeo = new THREE.CylinderGeometry(COLUMN_R, COLUMN_R, COLUMN_H, 24, 1, true);
    columnGeo.translate(0, COLUMN_H / 2, 0);
    const column = new THREE.Mesh(columnGeo, columnMat);
    const ringMat = new THREE.MeshBasicMaterial({ color: PINK, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide });
    const ringGeo = new THREE.RingGeometry(RING[0], RING[1], 40);
    ringGeo.rotateX(-Math.PI / 2);
    ringGeo.translate(0, 0.03, 0);
    const ring = new THREE.Mesh(ringGeo, ringMat);
    const diamondMat = new THREE.MeshBasicMaterial({ color: PINK, depthTest: false, depthWrite: false, transparent: true });
    const diamondGeo = new THREE.OctahedronGeometry(0.22);
    diamondGeo.scale(1, 1.6, 1);
    this.diamond = new THREE.Mesh(diamondGeo, diamondMat);
    this.diamond.renderOrder = 10;
    // (it bobs and turns by the clock, so nothing need call it each frame)
    this.diamond.onBeforeRender = () => {
      const t = performance.now() / 1000;
      this.diamond.position.y = DIAMOND_Y + Math.sin(t * 2.4) * 0.12;
      this.diamond.rotation.y = t * 1.5;
      this.diamond.updateMatrixWorld();
    };
    for (const o of [column, ring, this.diamond]) {
      o.frustumCulled = false;
      this.object.add(o);
    }
    this.disposables.push(fade, columnMat, columnGeo, ringMat, ringGeo, diamondMat, diamondGeo);
  }

  /** Stand it at a floor point, or hide it (null). */
  set(at: { x: number; y: number; z: number } | null) {
    this.object.visible = !!at;
    if (at) this.object.position.set(at.x, at.y, at.z);
  }

  dispose() {
    this.object.removeFromParent();
    for (const d of this.disposables) d.dispose();
  }
}
