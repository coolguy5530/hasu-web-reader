import type * as THREE from "three";

/**
 * The game's screen is opaque: its shaders write alpha into the frame (the crowd's opaque AudienceBody writes its
 * atlas's alpha, 0 on parts of the bodies; outline edges write less than 1), blending inside the frame can read it
 * (DstAlpha), and the display ignores it. three.js (r170) always makes an alpha canvas, which would let the page show
 * through those pixels. So the frame keeps its alpha while it's drawn, and once it's done this sets the canvas's
 * alpha to 1 without touching its colours (a clear masked to alpha), as the screen shows it.
 */
export function showOpaque(renderer: THREE.WebGLRenderer) {
  const target = renderer.getRenderTarget();
  const scissor = renderer.getScissorTest();
  renderer.setRenderTarget(null);
  renderer.setScissorTest(false);
  const gl = renderer.getContext();
  const color = renderer.state.buffers.color;
  color.setClear(0, 0, 0, 1, false); // through three's state cache: its next clear sets its own colour again
  gl.colorMask(false, false, false, true);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.colorMask(true, true, true, true);
  color.setMask(true); // three's cached mask now matches the one just set
  renderer.setScissorTest(scissor);
  renderer.setRenderTarget(target);
}
