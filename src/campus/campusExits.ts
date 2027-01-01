import * as THREE from "three";
import { Ground, type JoinFilter } from "./ground.ts";
import { createPortalRenderer, swung, type Portal, type PortalLook } from "./portals.ts";
import { roomFrame } from "./doorRamp.ts";
import { toWalk } from "./referenceSpace.ts";
import { DOOR_SPECS, OUTDOOR_PORTALS, SCENE_VARIANTS, localToSuite, makeOutdoorPortalTransform, type Frame, type OutdoorPortal } from "./suiteLayout.ts";

/**
 * A reference room's ways out onto the campus, seamless, on computers only (the user's choice, 2026-12-31: phones
 * teleport out; port plan item 26, part 4): the reference's exits (`suite-manager.js` `_buildExteriors`, `_dressExits`,
 * the outdoor renderer in its doorways). While she's in a room she walked into from the campus, the campus is kept
 * (campusStage.ts shelves it), and each of the room's doors out shows it through a camera carried out of the room by the
 * door's transform (the same as the way in: `roomFrame`), its leaves open; she walks out, and once she's 0.15 m past its
 * plane, in line with the doorway, the stage gives her back the campus (`exited`).
 *
 * Space: the room's own, at the stage's origin (the room she's in); the campus is the walk's space, where `roomFrame`
 * puts the room.
 */

const SWING = 1.48; // the reference's DOOR_SWING: its exits' leaves stand 1.48 rad open, into the room
const CROSS = 0.15; // m out past the door plane she's on the campus
const SIDE = 0.6; // m wider than the doorway she may be and still be walking out by it
const SILL_OUT = 0.6; // m of floor laid out past the door plane (the campus's is where she walks once out: the stage's)
const DOOR_MARGIN = 0.35; // reach of an open doorway on either side of its plane, where its modelled shut door doesn't count

interface Exit {
  p: OutdoorPortal;
  /** The room in the walk's space: its own space turned and moved (roomFrame). */
  frame: Frame;
  /** In the room's space: the door's middle on its floor, the heading out, its half width and height. */
  at: THREE.Vector3;
  out: number;
  half: number;
  height: number;
  mark: THREE.Mesh;
  leaf: THREE.Mesh;
  sill: Ground;
  openSince: number;
  /** The way out as the portal renderer takes it (its camera carried out onto the campus). */
  portal: Portal;
}

/** The sky in the ways out not drawn (all but the nearest: the reference's maxOutdoor), by the room's light (its SKY). */
const SKY: Record<string, number> = { day: 0xb8d8ee, evening: 0xe8b58a, night: 0x1d2d4e };

export class CampusExits {
  private exits: Exit[] = [];
  private portals;
  /** What the stage draws in the room (the marks and open leaves), in its space. */
  readonly group = new THREE.Group();
  private joined: { from: Ground; to: Ground } | null = null;
  /** Draws the campus into a doorway's picture with this camera (in the walk's space), clipped at the door plane. */
  private drawCampus: (camera: THREE.PerspectiveCamera, clip: THREE.Plane) => void;

  /** The room's light (its manifest's): the sky in the ways out not drawn. */
  private sky: number;

  /** `sceneId`: the room she's in (a light version counts as its room), `lighting` its light. */
  constructor(renderer: THREE.WebGLRenderer, sceneId: string, lighting: string, drawCampus: (camera: THREE.PerspectiveCamera, clip: THREE.Plane) => void) {
    this.drawCampus = drawCampus;
    this.sky = SKY[lighting] ?? SKY.day;
    this.portals = createPortalRenderer({ renderer, quality: "mid" });
    this.group.name = "campus-exits";
    const t = performance.now();
    for (const p of OUTDOOR_PORTALS) {
      if (!SCENE_VARIANTS.get(p.targetScene)?.includes(sceneId)) continue;
      const spec = DOOR_SPECS[p.id], w = p.outdoor.w, h = p.outdoor.h, i = p.indoor;
      const at = new THREE.Vector3(i.at[0], i.y, i.at[1]);
      // (the mark faces into the room: its +z there, its −z leads out)
      const mark = this.portals.makePortalMark({ w, h });
      mark.name = `portal-mark-${p.id}`;
      mark.position.copy(at);
      mark.rotation.y = i.out + Math.PI;
      const leaf = this.portals.makeDoorPrism({ w, h: Math.min(h, spec?.h ?? h), color: spec?.a?.color ?? spec?.leafColor ?? 0x808080, doubleLeaf: w > 1, swing: SWING, hingeSide: 1, slide: 0 });
      leaf.name = `door-leaf-${p.id}`;
      leaf.position.copy(at);
      leaf.rotation.y = i.out + Math.PI;
      this.group.add(mark, leaf);
      // (her floor out past the doorway, at its floor: the room's ends at the door)
      const strip = new THREE.Mesh(new THREE.PlaneGeometry(Math.max(0.6, w - 0.3), SILL_OUT + 0.3).rotateX(-Math.PI / 2).translate(0, 0, -(SILL_OUT - 0.3) / 2));
      strip.position.copy(at);
      strip.rotation.y = i.out + Math.PI;
      const sill = new Ground(strip, null);
      strip.geometry.dispose();
      const f = roomFrame(p), nO = makeOutdoorPortalTransform(p).nO, door = toWalk(p.outdoor.at[0], p.outdoor.y, p.outdoor.at[1]);
      const portal: Portal = {
        id: p.id, mark, targetIsOutdoor: true, turn: f.yaw, inset: 0.05,
        toTarget: (x, y, z) => { const o = localToSuite(f, x, y, z); return [o.x, o.y, o.z]; },
        // (the door plane on the campus, the heading out onto it)
        clip: { at: [door.x, door.y, door.z], into: [nO[0], nO[1]] },
        renderTarget: (cam, _rt, plane) => this.drawCampus(cam, plane),
      };
      this.exits.push({ p, frame: f, at, out: i.out, half: w / 2, height: h, mark, leaf, sill, openSince: t, portal });
    }
    this.group.updateMatrixWorld(true);
  }

  /** Whether a door of the room is one of its ways out onto the campus, open: she walks out by it, no E. */
  isOpen(id: string): boolean { return this.exits.some((e) => e.p.id === id); }
  /** The room's ways out, by their doors' ids (the campus's doors they are). */
  get ids(): string[] { return this.exits.map((e) => e.p.id); }
  /** Whether the room has any way out onto the campus. */
  get any(): boolean { return this.exits.length > 0; }

  /** How far a point of the room's space is out past an exit's plane (> 0 out on the campus), and to its side. */
  private outO(e: Exit, x: number, z: number) { return (x - e.at.x) * Math.sin(e.out) + (z - e.at.z) * Math.cos(e.out); }
  private lateral(e: Exit, x: number, z: number) { return (x - e.at.x) * Math.cos(e.out) - (z - e.at.z) * Math.sin(e.out); }

  /** The room's modelled shut doors in its open exits don't count, nor does the room past them; the exits' sills do. */
  private accept: JoinFilter = (p, level, owner) => {
    for (const e of this.exits) {
      if (owner === e.sill) return true;
      const o = this.outO(e, p.x, p.z), t = Math.abs(this.lateral(e, p.x, p.z));
      if (t > e.half + 0.05 || p.y < e.at.y - 0.3 || p.y > e.at.y + e.height + 0.2) continue;
      if (!level && Math.abs(o) < DOOR_MARGIN) return false;
    }
    return true;
  };
  /** Her floor and walls in the room (`room`: the room's or the building's), with its ways out open. */
  walkable(room: Ground): Ground {
    if (!this.exits.length) return room;
    if (this.joined?.from === room) return this.joined.to;
    this.joined = { from: room, to: Ground.join([room, ...this.exits.map((e) => e.sill)], this.accept) };
    return this.joined.to;
  }

  /** Swings the leaves open (they open as the room comes in: the campus is there). */
  update(t: number) {
    for (const e of this.exits) e.leaf.userData.setAjar(swung(e.openSince, t));
  }

  /** The exit she's walked out by (0.15 m past its plane, in line with its doorway), or null. */
  exited(her: THREE.Vector3): string | null {
    for (const e of this.exits) {
      if (this.outO(e, her.x, her.z) > CROSS && Math.abs(this.lateral(e, her.x, her.z)) < e.half + SIDE && Math.abs(her.y - e.at.y) < 1.2) return e.p.id;
    }
    return null;
  }
  /** The room's frame on the campus by the way out nearest `her` (they agree but for a door's few cm: the school's two), or null. */
  frameNear(her: THREE.Vector3): Frame | null {
    let best: Exit | null = null, d = Infinity;
    for (const e of this.exits) {
      const k = her.distanceTo(e.at);
      if (k < d) [best, d] = [e, k];
    }
    return best?.frame ?? null;
  }
  /** Where the room stands on the campus as seen through an exit (the walk's space): its frame. */
  frameOf(id: string): Frame | null {
    return this.exits.find((e) => e.p.id === id)?.frame ?? null;
  }

  /**
   * Draws the campus into the way out nearest the camera (the whole campus is drawn for it: one a frame, as the
   * reference's maxOutdoor), the others the room's sky, for the next picture of the room with this camera.
   */
  renderPortals(camera: THREE.PerspectiveCamera) {
    const eye = camera.getWorldPosition(this.eye);
    let near: Exit | null = null;
    for (const e of this.exits) if (!near || eye.distanceToSquared(e.at) < eye.distanceToSquared(near.at)) near = e;
    for (const e of this.exits) if (e !== near) (e.mark.userData.portal as PortalLook).setFlat(this.sky);
    return this.portals.renderPortals({ hostCamera: camera, portals: near ? [near.portal] : [] });
  }
  private eye = new THREE.Vector3();

  /** Frees the marks, leaves, sills and the picture's target. */
  dispose() {
    for (const e of this.exits) e.sill.dispose();
    this.exits = [];
    this.group.removeFromParent();
    this.portals.dispose();
  }

  /** For checks: the room's ways out and whether each shows the campus. */
  get stats() {
    return this.exits.map((e) => ({ id: e.p.id, live: !!(e.mark.userData.portal as PortalLook).live }));
  }
}
