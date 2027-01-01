import * as THREE from "three";

/**
 * Doorways that show the real space behind them (port plan item 26, seamless doors): hoo-knows' campus archive's
 * `viewer/portal-renderer.js`, ported with types (its owner's permission, D2; its comments kept), for rooms seen from a
 * room (the campus's side comes with its outdoor doors). Whatever lies behind a door is drawn into one shared render
 * target through a camera carried through that door (into the target's own space where it has one: toTarget, turn),
 * and a "mark" in the doorway samples that picture in screen space.
 *
 * Door frame: the origin is the middle of the sill, +y up, +z points at the viewer in the host space, -z leads through
 * the doorway.
 *
 * In the rooms the doors are part of the walls, modelled shut, with frames and handles that stand up to PULL out of the
 * wall. A mark there lies in the plane of the door but takes the depth of a plane PULL in front of it, so it covers the
 * shut leaf while everything nearer (furniture, people, the open leaf) still covers the mark. When the camera is in the
 * doorway itself, the mark is all around it and in front of everything.
 */

/**
 * Nothing of the target space is shown this close to its door plane: its own shut leaves and the wall around them are
 * there. Where they stand out further into the room, its door says so (`inset` of that side in DOOR_SPECS). A reveal
 * closes the gap this leaves.
 */
export const INSET = 0.16;
const REVEAL_SHORT = 0.001; // a reveal ends this far before the clip plane, so that nothing of the space behind can stand before its frame
/** How far in front of its door plane a mark in a room counts for the depth test. */
export const PULL = 0.2;
/** The target's longer side, by quality (px). */
const RT_CAP = { low: 512, mid: 768, high: 1024 } as const;
export type PortalQuality = keyof typeof RT_CAP;
const MIN_RECT_PX = 8, KEEP_RECT_PX = 6; // a doorway smaller than this on screen is not worth a pass and stays shut; one that shows its picture already keeps it a little longer
const SWING_MS = 700;
const UP = new THREE.Vector3(0, 1, 0);

/** How far a door that began to open at `since` stands open now: 0 (shut) to 1. */
export function swung(since: number, t = performance.now()): number {
  const k = Math.min(1, Math.max(0, (t - since) / SWING_MS));
  return k * k * (3 - 2 * k);
}

// ---- shaders --------------------------------------------------------------------------------------------------------
// Depth of a fragment as if it were where its line of sight crosses the plane z = `front` of the door frame; the near plane once the eye is past it.
const FRONT_VERT = "varying vec3 vDoorPos,vDoorEye,vDoorView;";
const FRONT_MAIN = "vec4 doorView=modelViewMatrix*vec4(position,1.);vDoorPos=position;vDoorEye=(inverse(modelViewMatrix)*vec4(0.,0.,0.,1.)).xyz;vDoorView=doorView.xyz;";
const FRONT_FRAG = `uniform mat4 projectionMatrix;varying vec3 vDoorPos,vDoorEye,vDoorView;
float frontDepth(float front,float slack){
 float near=projectionMatrix[3][2]/(projectionMatrix[2][2]-1.),d=vDoorEye.z-vDoorPos.z;
 float z=vDoorEye.z>front&&d>1e-5?(vDoorEye.z-front)/d*vDoorView.z:0.;
 z=min(z,-near*slack);
 return clamp((projectionMatrix[2][2]*z+projectionMatrix[3][2])/-z*.5+.5,0.,1.);
}`;
const INDOOR_VERT = `${FRONT_VERT}void main(){${FRONT_MAIN}gl_Position=projectionMatrix*doorView;}`;
// uFlat: a plain linear colour instead of a picture when its alpha is 1.
// The target holds colour encoded for the screen (fitTarget): decoded here, encoded again as the canvas wants it.
const INDOOR_FRAG = `uniform sampler2D uImg;uniform vec2 uSize;uniform vec3 uDoor;uniform vec4 uFlat;
${FRONT_FRAG}
void main(){
 if(vDoorEye.z>0.){ // only what is seen through the opening, not the box behind the wall
  vec2 at=mix(vDoorEye.xy,vDoorPos.xy,vDoorEye.z/max(vDoorEye.z-vDoorPos.z,1e-5));
  if(abs(at.x)>uDoor.x*.5||at.y<0.||at.y>uDoor.y)discard;
 }else if(abs(vDoorEye.x)>uDoor.x*.5||vDoorEye.y<0.||vDoorEye.y>uDoor.y||vDoorEye.z<-uDoor.z)discard; // from behind the wall
 gl_FragDepth=frontDepth(${PULL.toFixed(3)},1.004);
 vec3 c=uFlat.rgb;
 if(uFlat.a<.5){
  c=clamp(texture2D(uImg,gl_FragCoord.xy/uSize).rgb,0.,1.);
  c=sRGBTransferEOTF(vec4(c,1.)).rgb;
 }
 gl_FragColor=vec4(c,1.);
 #include <colorspace_fragment>
}`;

/** The open leaves are plainly shaded boxes. Where they start at the wall they must also lie in front of the mark. */
function pullPrism(shader: THREE.WebGLProgramParametersWithUniforms) {
  shader.vertexShader = `${FRONT_VERT}\n${shader.vertexShader.replace("#include <begin_vertex>", `#include <begin_vertex>\n${FRONT_MAIN}`)}`;
  shader.fragmentShader = `${FRONT_FRAG}\n${shader.fragmentShader.replace("#include <colorspace_fragment>", `#include <colorspace_fragment>
gl_FragDepth=vDoorEye.z>0.&&vDoorPos.z<${(PULL + 0.015).toFixed(3)}?min(gl_FragCoord.z,frontDepth(${(PULL + 0.015).toFixed(3)},1.002)):gl_FragCoord.z;`)}`;
}

// ---- geometry -------------------------------------------------------------------------------------------------------
/** Floor, ceiling, sides and back of a box behind the doorway, open towards the viewer. x ∈ [-w/2, w/2], y ∈ [0, h], z ∈ [-depth, 0]. */
export function markGeometry(w: number, h: number, depth: number): THREE.BufferGeometry {
  const x1 = w / 2, x0 = -x1, s = -depth, a: number[] = [];
  const quad = (p: number[], q: number[], r: number[], t: number[]) => a.push(...p, ...q, ...r, ...p, ...r, ...t);
  quad([x0, 0.003, 0], [x1, 0.003, 0], [x1, 0.003, s], [x0, 0.003, s]);
  quad([x0, h, 0], [x1, h, 0], [x1, h, s], [x0, h, s]);
  quad([x0, 0, 0], [x0, 0, s], [x0, h, s], [x0, h, 0]);
  quad([x1, 0, 0], [x1, 0, s], [x1, h, s], [x1, h, 0]);
  quad([x0, 0, s], [x1, 0, s], [x1, h, s], [x0, h, s]);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(a, 3));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

export interface LeafShape {
  w: number;
  h: number;
  thickness?: number;
  doubleLeaf?: boolean;
  /** Radians, positive towards +z (the host room), negative through the doorway. */
  swing?: number;
  /** 1 for the jamb at +x, −1 for the one at −x. */
  hingeSide?: number;
  /** ±1 for a sliding door, pushed aside towards ±x. */
  slide?: number;
  /** How far it has opened, from 0 (shut) to 1. */
  ajar?: number;
}

/** One or two plain boxes, turned about the jambs, as one geometry in the door's frame. Each side has its own shade. */
export function prismGeometry({ w, h, thickness = 0.045, doubleLeaf = false, swing = 0, hingeSide = 1, slide = 0, ajar = 1 }: LeafShape): THREE.BufferGeometry {
  const pos: number[] = [], col: number[] = [], v = new THREE.Vector3(), n = new THREE.Vector3(), side = Math.sign(swing) || 1, angle = Math.abs(swing) * ajar;
  const width = doubleLeaf && !slide ? w / 2 : w, gap = 0.012;
  for (const hinge of doubleLeaf && !slide ? [-1, 1] : [Math.sign(hingeSide) || 1]) {
    const box = new THREE.BoxGeometry(width, h - gap * 2, thickness).toNonIndexed();
    // Along the leaf (away from the jamb), and across it (away from the opening, so the open leaf leaves the doorway clear).
    const [ax, az, bx, bz, x0, z0] = slide ? [slide, 0, 0, side, slide * w * (ajar - 0.5), side * 0.03]
      : [-hinge * Math.cos(angle), side * Math.sin(angle), hinge * Math.sin(angle), side * Math.cos(angle), (hinge * w) / 2, 0];
    const p = box.attributes.position, q = box.attributes.normal, flip = ax * bz - az * bx < 0; // a mirrored box is wound the other way
    for (let i = 0; i < p.count; i += 3) for (const k of flip ? [i, i + 2, i + 1] : [i, i + 1, i + 2]) {
      v.fromBufferAttribute(p, k);
      n.fromBufferAttribute(q, k);
      const along = v.x + width / 2, across = v.z + thickness / 2;
      pos.push(x0 + ax * along + bx * across, v.y + h / 2, z0 + az * along + bz * across);
      const large = Math.abs(n.z) > 0.5;
      const shade = large ? (n.z > 0 ? 0.82 : 1) : n.y > 0.5 ? 1.1 : 0.66;
      col.push(shade, shade, shade);
    }
    box.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/**
 * What closes the gap that the clip plane leaves behind a doorway w wide and h high: jambs, lintel and sill from its
 * plane to `depth` behind it, and there a frame around `to` ({ w, h, x }: the opening as the space behind has it, x its
 * middle), as far as that is narrower. In the door's frame.
 */
export function revealGeometry({ w, h, depth, to = null, color }: { w: number; h: number; depth: number; to?: { w: number; h: number; x?: number } | null; color: number }): THREE.BufferGeometry {
  const pos: number[] = [], col: number[] = [], tint = new THREE.Color(), x0 = -w / 2, x1 = w / 2, s = -depth;
  const quad = (shade: number, p: number[], q: number[], r: number[], t: number[]) => {
    pos.push(...p, ...q, ...r, ...p, ...r, ...t);
    tint.set(color).multiplyScalar(shade);
    for (let i = 0; i < 6; i++) col.push(tint.r, tint.g, tint.b);
  };
  for (const x of [x0, x1]) quad(0.55, [x, 0, 0], [x, 0, s], [x, h, s], [x, h, 0]);
  quad(0.45, [x0, h, 0], [x1, h, 0], [x1, h, s], [x0, h, s]);
  quad(0.4, [x0, -0.002, 0], [x1, -0.002, 0], [x1, -0.002, s], [x0, -0.002, s]);
  if (to) {
    const middle = to.x ?? 0, a = Math.max(x0, middle - to.w / 2), b = Math.min(x1, middle + to.w / 2), top = Math.min(h, to.h);
    const face = (l: number, r: number, y0: number, y1: number) => { if (r - l > 1e-3 && y1 - y0 > 1e-3) quad(0.7, [l, y0, s], [r, y0, s], [r, y1, s], [l, y1, s]); };
    face(x0, a, 0, h);
    face(b, x1, 0, h);
    face(a, b, top, h);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  return g;
}

/** A doorway's mark, as made by makePortalMark: its look. */
export interface PortalLook {
  w: number;
  h: number;
  depth: number;
  shows: "live" | "flat" | null;
  readonly live: boolean;
  material: THREE.ShaderMaterial;
  setLive(target: THREE.WebGLRenderTarget, size: THREE.Vector2): void;
  setFlat(color: THREE.ColorRepresentation): void;
  clear(): void;
}

/** A portal, as renderPortals takes it: its mark, and how to draw what's behind it. */
export interface Portal {
  id: string;
  mark: THREE.Mesh;
  /** Draws the target space into the target; clipPlane keeps what lies INSET past its door plane, camera is reused. */
  renderTarget: (camera: THREE.PerspectiveCamera, rt: THREE.WebGLRenderTarget, clipPlane: THREE.Plane) => void;
  /** How far behind that plane the target space begins (default: INSET). */
  inset?: number;
  /** Of the camera (default 400 for a room, 1800 for the campus: targetIsOutdoor). */
  far?: number;
  /** Whether the target space is the campus (its far). */
  targetIsOutdoor?: boolean;
  /**
   * Host space to target space (default: the same space), and `turn` (radians about y) the same for directions: the
   * host camera carried through the door into a space of its own (a room's way out onto the campus).
   */
  toTarget?: (x: number, y: number, z: number) => [number, number, number];
  turn?: number;
  /** The door plane in the target space and the heading that leads into it (default: from the mark). */
  clip?: { at: [number, number, number]; into: [number, number] };
}

/**
 * Calls `draw` with `extras` (her stand and shadow, from the host space) moved into `scene` where they stand, then puts
 * each back in its parent with the position, rotation, scale and matrix it had. Not attach() back: that rebuilds them
 * from a matrix every frame, and a turn of more than 90° comes back as the Euler (π, π − yaw, π) (she flipped round
 * every frame by an open doorway while member.ts set only rotation.y).
 */
export function drawWithExtras(scene: THREE.Object3D, extras: readonly THREE.Object3D[], draw: () => void) {
  const kept = extras.map((o) => ({ o, parent: o.parent, position: o.position.clone(), rotation: o.rotation.clone(), scale: o.scale.clone(), matrix: o.matrix.clone() }));
  for (const o of extras) scene.attach(o);
  try {
    draw();
  } finally {
    for (const { o, parent, position, rotation, scale, matrix } of kept) {
      if (parent) parent.add(o);
      else o.removeFromParent();
      o.position.copy(position);
      o.rotation.copy(rotation);
      o.scale.copy(scale);
      o.matrix.copy(matrix);
    }
  }
}

export type PortalRenderer = ReturnType<typeof createPortalRenderer>;

/**
 * Options: renderer, quality (the target's longer side is at most 512 / 768 / 1024 px). Rooms are always drawn live here
 * (the reference's 'live' backdrop: its 'none' is the walk's teleport doors).
 */
export function createPortalRenderer({ renderer, quality = "low" }: { renderer: THREE.WebGLRenderer; quality?: PortalQuality }) {
  let rtCap: number = RT_CAP[quality] ?? RT_CAP.mid;
  let rt: THREE.WebGLRenderTarget | null = null, shown: { id: string; rect: number[] }[] = [], disposed = false;
  const made = new Set<THREE.Mesh>(); // every mark and prism that is not freed yet
  const cam = new THREE.PerspectiveCamera(), clipPlane = new THREE.Plane(), buffer = new THREE.Vector2(), clear = new THREE.Color(), scissor = new THREE.Vector4();
  const eye = new THREE.Vector3(), v = new THREE.Vector3(), m = new THREE.Matrix4(), q = new THREE.Quaternion();

  renderer.localClippingEnabled = true;

  /** Makes the shared target, or fits it to the drawing buffer: the same shape, its longer side at most rtCap. */
  function fitTarget(): THREE.WebGLRenderTarget {
    renderer.getDrawingBufferSize(buffer);
    const k = Math.min(1, rtCap / Math.max(buffer.x, buffer.y, 1)), w = Math.max(1, Math.round(buffer.x * k)), h = Math.max(1, Math.round(buffer.y * k));
    if (!rt) {
      // 8-bit, holding colour encoded for the screen as the canvas does: three.js encodes its materials' in their shaders
      // for it (an "XR" target: as texture.colorSpace says), and what writes screen colour itself (the members' toon
      // shaders, the campus's programs) writes it as it would to the canvas, nothing encoded again on write (RGBA8, not
      // the sRGB format, which encoded hers twice: she was drawn pale, #991); the mark decodes it once. Dark tones keep as
      // well as in the sRGB format. Only the mark reads it: a three.js material would take "sRGB" as decoded already.
      rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.UnsignedByteType, colorSpace: THREE.SRGBColorSpace, depthBuffer: true, generateMipmaps: false });
      (rt as THREE.WebGLRenderTarget & { isXRRenderTarget: boolean }).isXRRenderTarget = true;
      rt.texture.internalFormat = "RGBA8";
      rt.texture.name = "portal-view";
      rt.scissorTest = true;
    } else if (rt.width !== w || rt.height !== h) rt.setSize(w, h);
    return rt;
  }
  /** Frees the target. It comes back with the next portal drawn. */
  function freeTarget() {
    rt?.dispose();
    rt = null;
    shown = [];
    for (const o of made) (o.userData.portal as PortalLook | undefined)?.live && (o.userData.portal as PortalLook).clear();
  }

  /**
   * The mesh that fills a doorway w wide and h high, for a scene drawn straight to the screen. Place it by the door frame.
   * Its userData.portal (PortalLook) is only visible while it has something to show; otherwise the shut door there is
   * seen. Free it with free().
   */
  function makePortalMark({ w, h, depth = Math.max(w / 2 + 0.12, 1.12) }: { w: number; h: number; depth?: number }): THREE.Mesh {
    const mat = new THREE.ShaderMaterial({
      side: THREE.DoubleSide, blending: THREE.NoBlending, vertexShader: INDOOR_VERT, fragmentShader: INDOOR_FRAG,
      uniforms: { uImg: { value: null }, uSize: { value: new THREE.Vector2(1, 1) }, uDoor: { value: new THREE.Vector3(w, h, depth) }, uFlat: { value: new THREE.Vector4(0, 0, 0, 0) } },
    });
    mat.name = "portal-live-indoor";
    const mark = new THREE.Mesh(markGeometry(w, h, depth), mat), u = mat.uniforms;
    mark.name = "portal-mark";
    mark.visible = false;
    const look: PortalLook = {
      w, h, depth, shows: null, get live() { return this.shows === "live"; }, material: mat,
      setLive(target, size) {
        u.uImg.value = target.texture;
        (u.uSize.value as THREE.Vector2).copy(size);
        (u.uFlat.value as THREE.Vector4).w = 0;
        this.shows = "live";
        mark.visible = true;
      },
      setFlat(color) {
        const c = new THREE.Color(color);
        u.uImg.value = null;
        (u.uFlat.value as THREE.Vector4).set(c.r, c.g, c.b, 1);
        this.shows = "flat";
        mark.visible = true;
      },
      clear() {
        u.uImg.value = null;
        this.shows = null;
        mark.visible = false;
      },
    };
    mark.userData.portal = look;
    made.add(mark);
    return mark;
  }

  /**
   * The open leaf (or two) of a doorway w wide: plain boxes turned about the jambs (LeafShape). pull: whether it stands
   * before a mark in a room (see the top). It lies beside the opening; userData.setAjar(k) swings it from 0 (shut, across
   * the opening) to 1 (open). Free it with free().
   */
  function makeDoorPrism({ color = 0x7b563a, pull = true, ...shape }: LeafShape & { color?: number; pull?: boolean }): THREE.Mesh {
    const mat = new THREE.MeshBasicMaterial({ color, vertexColors: true });
    mat.name = "door-prism";
    if (pull) {
      mat.onBeforeCompile = pullPrism;
      mat.customProgramCacheKey = () => "door-prism-pull";
    }
    const prism = new THREE.Mesh(prismGeometry(shape), mat);
    let at = 1;
    prism.userData.setAjar = (ajar: number) => {
      if (ajar === at) return;
      at = ajar;
      const position = prism.geometry.attributes.position as THREE.BufferAttribute, next = prismGeometry({ ...shape, ajar });
      position.copyArray(next.attributes.position.array as Float32Array);
      position.needsUpdate = true;
      next.dispose();
      prism.geometry.computeBoundingBox();
      prism.geometry.computeBoundingSphere();
    };
    prism.name = "door-prism";
    made.add(prism);
    return prism;
  }

  /**
   * The reveal of a doorway (revealGeometry); inset: as of the portal. It is part of the picture only: add it to the
   * target space for the time of renderTarget(). Free it with free().
   */
  function makeReveal({ inset = INSET, ...shape }: { w: number; h: number; to?: { w: number; h: number; x?: number } | null; color: number; inset?: number }): THREE.Mesh {
    const reveal = new THREE.Mesh(revealGeometry({ ...shape, depth: inset - REVEAL_SHORT }), new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
    reveal.name = (reveal.material as THREE.Material).name = "door-reveal";
    reveal.frustumCulled = false;
    made.add(reveal);
    return reveal;
  }

  /** Removes a mark, prism or reveal from its scene and frees it. */
  function free(o: THREE.Mesh | null | undefined) {
    if (!o || !made.delete(o)) return;
    o.removeFromParent();
    o.geometry.dispose();
    ((o.userData.portal as PortalLook | undefined)?.material ?? (o.material as THREE.Material)).dispose();
  }

  /** The host camera's eye in a mark's own frame. */
  function eyeAt(hostCamera: THREE.Camera, mark: THREE.Object3D, out: THREE.Vector3) {
    return out.setFromMatrixPosition(hostCamera.matrixWorld).applyMatrix4(m.copy(mark.matrixWorld).invert());
  }

  /**
   * Where a doorway is on a picture of width × height: [x, y, w, h] in pixels from the lower left, or null when it is out
   * of view or seen from behind. The camera's and the mark's world matrices must be up to date.
   */
  function doorRect(hostCamera: THREE.PerspectiveCamera, mark: THREE.Mesh, width: number, height: number): number[] | null {
    const { w, h, depth } = mark.userData.portal as PortalLook, e = eyeAt(hostCamera, mark, eye), x = w / 2;
    if (e.z <= -depth || (e.z <= 0 && (Math.abs(e.x) > x || e.y < 0 || e.y > h))) return null; // behind the wall
    const faces: number[][][] = [[[-x, 0, 0], [x, 0, 0], [x, h, 0], [-x, h, 0]]];
    if (e.z <= 0) { // in the doorway: the box around you, not the open side behind you
      const s = -depth;
      faces[0] = [[-x, 0, s], [x, 0, s], [x, h, s], [-x, h, s]];
      faces.push([[-x, 0, 0], [-x, 0, s], [-x, h, s], [-x, h, 0]], [[x, 0, 0], [x, 0, s], [x, h, s], [x, h, 0]], [[-x, 0, 0], [x, 0, 0], [x, 0, s], [-x, 0, s]], [[-x, h, 0], [x, h, 0], [x, h, s], [-x, h, s]]);
    }
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    const p = hostCamera.projectionMatrix.elements;
    m.multiplyMatrices(hostCamera.matrixWorldInverse, mark.matrixWorld);
    const add = (a: THREE.Vector3) => {
      const nx = (p[0] * a.x + p[8] * a.z) / -a.z, ny = (p[5] * a.y + p[9] * a.z) / -a.z;
      x0 = Math.min(x0, nx); x1 = Math.max(x1, nx); y0 = Math.min(y0, ny); y1 = Math.max(y1, ny);
    };
    const FRONT = -1e-3; // only what is ahead of the eye; not the near plane, as the box goes on where that cuts the opening
    for (const face of faces) {
      const pts = face.map((c) => new THREE.Vector3(c[0], c[1], c[2]).applyMatrix4(m));
      pts.forEach((a, i) => {
        const b = pts[(i + 1) % 4];
        if (a.z <= FRONT) add(a);
        if ((a.z <= FRONT) !== (b.z <= FRONT)) add(v.lerpVectors(a, b, (FRONT - a.z) / (b.z - a.z)));
      });
    }
    if (!(x1 > -1 && x0 < 1 && y1 > -1 && y0 < 1)) return null;
    // Two pixels more on each side, for the bilinear reads at the edge.
    const at = (n: number, size: number, pad: number) => Math.max(0, Math.min(size, (pad < 0 ? Math.floor : Math.ceil)((Math.max(-2, Math.min(2, n)) * 0.5 + 0.5) * size) + pad));
    const px = at(x0, width, -2), py = at(y0, height, -2), pw = at(x1, width, 2) - px, ph = at(y1, height, 2) - py;
    return pw > 0 && ph > 0 ? [px, py, pw, ph] : null;
  }

  /**
   * The host camera carried through the door: the same lens, so both pictures lie over each other pixel for pixel. What
   * lies between it and the target's door plane is cut off by the clip plane in the target's materials, not by an
   * oblique near plane: that one tilts the depth of the whole picture, and what lies millimetres in front of a wall then
   * flickers. Rooms share the host's space here, so the camera stays where the host's is.
   */
  function computePortalCamera(hostCamera: THREE.PerspectiveCamera, portal: Portal) {
    const { mark } = portal, { w, h } = mark.userData.portal as PortalLook;
    cam.fov = hostCamera.fov; cam.aspect = hostCamera.aspect; cam.zoom = hostCamera.zoom; cam.far = portal.far ?? (portal.targetIsOutdoor ? 1800 : 400);
    // Nothing shows nearer than the doorway's nearest corner; a near plane just before that keeps the depth fine.
    m.multiplyMatrices(hostCamera.matrixWorldInverse, mark.matrixWorld);
    let near = Infinity;
    for (const [x, y] of [[-w / 2, 0], [w / 2, 0], [w / 2, h], [-w / 2, h]]) near = Math.min(near, -v.set(x, y, 0).applyMatrix4(m).z);
    cam.near = Math.max(0.05, 0.9 * near);
    cam.updateProjectionMatrix();
    eye.setFromMatrixPosition(hostCamera.matrixWorld);
    if (portal.toTarget) cam.position.fromArray(portal.toTarget(eye.x, eye.y, eye.z));
    else cam.position.copy(eye);
    cam.quaternion.setFromRotationMatrix(hostCamera.matrixWorld);
    if (portal.turn) cam.quaternion.premultiply(q.setFromAxisAngle(UP, portal.turn));
    cam.updateMatrixWorld(true);
    const { clip } = portal;
    if (clip) clipPlane.setFromNormalAndCoplanarPoint(v.set(clip.into[0], 0, clip.into[1]).normalize(), eye.fromArray(clip.at));
    else clipPlane.setFromNormalAndCoplanarPoint(v.set(0, 0, -1).transformDirection(mark.matrixWorld), eye.setFromMatrixPosition(mark.matrixWorld));
    clipPlane.constant -= portal.inset ?? INSET;
    return cam;
  }

  /**
   * Narrows a camera whose picture is width × height to the part `rect` of it (as from doorRect()). Drawn with that
   * viewport, everything falls on the same pixels as before, and what cannot be seen through the doorway lies outside the
   * frustum. fov and aspect stay those of the whole picture.
   */
  function narrow(camera: THREE.PerspectiveCamera, [x, y, w, h]: number[], width: number, height: number) {
    const e = camera.projectionMatrix.elements, sx = width / w, sy = height / h, cx = (2 * x + w) / width - 1, cy = (2 * y + h) / height - 1;
    for (let i = 0; i < 16; i += 4) { e[i] = (e[i] - cx * e[i + 3]) * sx; e[i + 1] = (e[i + 1] - cy * e[i + 3]) * sy; }
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  }

  /** Draws one doorway into its part of the shared target. Returns the picture's rectangle in it, or null when the doorway is not in it. */
  function drawLive(portal: Portal, hostCamera: THREE.PerspectiveCamera): number[] | null {
    const target = fitTarget();
    const rect = doorRect(hostCamera, portal.mark, target.width, target.height);
    if (!rect) return null;
    computePortalCamera(hostCamera, portal);
    narrow(cam, rect, target.width, target.height);
    target.viewport.set(rect[0], rect[1], rect[2], rect[3]);
    target.scissor.set(rect[0], rect[1], rect[2], rect[3]); // the scissor also bounds the clear
    renderer.autoClear = true;
    renderer.setRenderTarget(target);
    portal.renderTarget(cam, target, clipPlane);
    (portal.mark.userData.portal as PortalLook).setLive(target, buffer);
    return rect;
  }

  /**
   * Draws what is behind every doorway in view, the nearest door last, and lights up their marks: each into its part of
   * the one target. Call it before the host scene is drawn. An empty `portals` frees the target. Returns { shown,
   * activeDoorIds (nearest last), skipped (the doors in view that show nothing: too small; they should look shut),
   * targetSize }.
   */
  function renderPortals({ hostCamera, portals }: { hostCamera: THREE.PerspectiveCamera; portals: Portal[] }) {
    const skipped: string[] = [];
    shown = [];
    if (disposed || !portals.length) {
      if (rt) freeTarget();
      return { shown, activeDoorIds: [] as string[], skipped, targetSize: null as number[] | null };
    }
    if (renderer.getContext().isContextLost()) return { shown, activeDoorIds: [] as string[], skipped, targetSize: null as number[] | null };
    hostCamera.updateMatrixWorld();
    renderer.getDrawingBufferSize(buffer);
    const list: { portal: Portal; r: number }[] = [];
    for (const portal of portals) {
      portal.mark.updateWorldMatrix(true, false);
      const look = portal.mark.userData.portal as PortalLook;
      const rect = doorRect(hostCamera, portal.mark, buffer.x, buffer.y), least = look.live ? KEEP_RECT_PX : MIN_RECT_PX;
      if (rect && (rect[2] >= least || rect[3] >= least)) { list.push({ portal, r: eyeAt(hostCamera, portal.mark, eye).length() }); continue; }
      if (look.shows) look.clear();
      if (rect) skipped.push(portal.id);
    }
    if (!list.length) return { shown, activeDoorIds: [] as string[], skipped, targetSize: rt ? [rt.width, rt.height] : null };
    const activeDoorIds: string[] = [];
    list.sort((a, b) => b.r - a.r);
    const before = renderer.getRenderTarget(), alpha = renderer.getClearAlpha(), auto = renderer.autoClear, test = renderer.getScissorTest();
    renderer.getClearColor(clear);
    renderer.getScissor(scissor);
    try {
      for (const { portal } of list) {
        try {
          const rect = drawLive(portal, hostCamera);
          if (rect) { shown.push({ id: portal.id, rect }); activeDoorIds.push(portal.id); }
        } catch (e) {
          (portal.mark.userData.portal as PortalLook).clear();
          skipped.push(portal.id);
          console.warn(`[campus] doorway ${portal.id}: ${(e as Error)?.message ?? e}`);
        }
      }
    } finally {
      renderer.setRenderTarget(before);
      renderer.setClearColor(clear, alpha);
      renderer.autoClear = auto;
      renderer.setScissor(scissor);
      renderer.setScissorTest(test);
    }
    return { shown, activeDoorIds, skipped, targetSize: rt ? [rt.width, rt.height] : null };
  }

  return {
    makePortalMark, makeDoorPrism, makeReveal, free, doorRect, renderPortals, freeTarget,
    setQuality(name: PortalQuality) { rtCap = RT_CAP[name] ?? rtCap; },
    get targetSize() { return rt ? [rt.width, rt.height] : null; },
    /** Frees the target and every mark and prism made here. Safe to call twice. */
    dispose() {
      disposed = true;
      freeTarget();
      for (const o of [...made]) free(o);
    },
  };
}
