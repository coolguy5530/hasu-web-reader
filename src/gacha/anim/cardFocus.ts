import * as THREE from "three";

/**
 * CardFullFocusView3d (5.1.0): how the pull shows a card's face. The card's full art (image_card_full, 1728 × 1120 px at
 * 100 px a unit, pivot centred) is a SpriteRenderer under a SpriteMask whose sprite is the card back
 * (image_gacha_card_back, 720 × 990): the art shows only inside the card's shape, over a black fill of the same shape
 * (the BG renderer, Sprites/Custom/BetaMask). SetFocus (RVA 0x4B14FDC) takes the card's CardCoordinatesRecord for the
 * CardGetAnimation scene (XCoord, YCoord, Scale) and Apply (0x4B14CFC) places the art:
 *
 * - the correction: the art's localScale set to one, then the mask's world bounds over the art's, along x when the art
 *   is narrower than the mask (width over height of their sprites' rects), else along y: a cover fit. The bounds are
 *   Renderer.bounds, axis-aligned in world space, so the card's 5° tilt (card_open_front's localEulerAngles.z, which
 *   every clip leaves at 5) widens both boxes and the fit comes out about 6 % smaller than the rects' ratio (0.828
 *   rather than 0.884 for a 1728 × 1120 art); the archive footage matches the former (docs/gacha.md);
 * - localPosition (XCoord / 10⁶ × the art's width in px / 100 × the correction, the same with YCoord and the height, 0);
 * - localScale (Scale / 10000 + 100) / 100 × the correction on x and y (1 on z).
 *
 * SetFocusDefault (0x4B14FCC), for a card with no record: 0, 0 and scale 1.
 */
export interface Focus {
  pos: [number, number, number];
  scale: [number, number, number];
}

export function cardFocus(
  art: { w: number; h: number; ppu?: number },
  mask: { w: number; h: number; ppu?: number },
  coord: [number, number, number] | undefined,
  /** the mask's world rotation when Apply runs (Unity's euler angles, degrees) */
  euler: [number, number, number],
): Focus {
  const [x, y, s] = coord ?? [0, 0, 0];
  const scale = coord ? (s / 10000 + 100) / 100 : 1;
  // the boxes' extents: each sprite's rect (in units) turned by the rotation; Unity's ZXY euler order is three's "YXZ"
  // with x and y negated for the handedness (scene.ts), which leaves the absolute matrix entries the same
  const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(THREE.MathUtils.degToRad(-euler[0]), THREE.MathUtils.degToRad(-euler[1]), THREE.MathUtils.degToRad(euler[2]), "YXZ")).elements;
  const extent = (w: number, h: number, axis: 0 | 1) => (Math.abs(m[axis]) * w + Math.abs(m[4 + axis]) * h) / 2;
  const [aw, ah] = [art.w / (art.ppu ?? 100), art.h / (art.ppu ?? 100)];
  const [mw, mh] = [mask.w / (mask.ppu ?? 100), mask.h / (mask.ppu ?? 100)];
  const axis = art.w / art.h < mask.w / mask.h ? 0 : 1;
  const c = extent(mw, mh, axis) / extent(aw, ah, axis);
  // the offset divides the rect's pixels by a literal 100 (Apply's 0x42c80000), whatever the sprite's ppu
  return {
    pos: [((x / 1e6) * art.w) / 100 * c, ((y / 1e6) * art.h) / 100 * c, 0],
    scale: [scale * c, scale * c, 1],
  };
}
