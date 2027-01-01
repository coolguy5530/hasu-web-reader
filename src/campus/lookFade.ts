/**
 * The canvas's picture as it is now laid over it and faded out over `ms` (#1014: the campus's settled look coming in
 * after the walk started, one change instead of a pop). Call it right after drawing, in the same task: the drawing buffer
 * isn't kept past it. Sits just above the canvas, under the page's HUD, and takes no pointer.
 */
export function fadeFrom(canvas: HTMLCanvasElement, ms = 800) {
  if (!canvas.parentElement || !canvas.width || !canvas.height) return;
  const shot = document.createElement("canvas");
  shot.width = canvas.width;
  shot.height = canvas.height;
  const g = shot.getContext("2d");
  if (!g) return;
  g.drawImage(canvas, 0, 0);
  Object.assign(shot.style, {
    position: "absolute",
    left: `${canvas.offsetLeft}px`,
    top: `${canvas.offsetTop}px`,
    width: `${canvas.clientWidth}px`,
    height: `${canvas.clientHeight}px`,
    pointerEvents: "none",
    transition: `opacity ${ms}ms ease-in-out`,
  });
  canvas.after(shot);
  // (its first frame drawn opaque, then the fade: a transition set in the same frame as the element would be skipped)
  requestAnimationFrame(() => requestAnimationFrame(() => (shot.style.opacity = "0")));
  setTimeout(() => shot.remove(), ms + 100);
}
