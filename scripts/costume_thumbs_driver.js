/**
 * Render the cast editor's costume thumbnails with the choreo viewer itself, in the browser.
 *
 * Open a live paused at a moment its members stand facing the audience, with the venue off, e.g.
 *   live.html?live=fes-20251031&t=900&stage=0
 * start scripts/costume_thumbs_receiver.py, evaluate this file in the page (devtools console, or
 * Playwright's page.addScriptTag), then run
 *   await __renderCostumeThumbs({ slot: 1031, t: 900 })
 * It puts each exported costume of public/data/live_costumes.json on the slot through the cast
 * (LiveStage.setCast: the recorded pose on that costume's body), hides everyone else, the venue and the floor,
 * frames her whole body from the audience side, and POSTs a 3:4 crop of the canvas to the receiver.
 * `ids` limits it to some costumes; each costume is freed again after its picture. Reload the page
 * afterwards: it leaves the stage set up for this. scripts/render_costume_thumbs.mjs does all this in headless Chrome.
 */
window.__renderCostumeThumbs = async ({ slot = 1031, t = 900, ids = null, receiver = "http://127.0.0.1:8799", size = [300, 400] } = {}) => {
  const stage = window.__liveStage;
  if (!stage) throw new Error("no __liveStage: open a live first");
  // each frame as playing: paused, a jump or a costume's first frame would start the stage's own cloth run-in
  // (LiveStage PREROLL_S, drawn only when done) instead of the reset the run-up below starts from
  const draw = (at) => {
    stage.playback.playing = true;
    stage.update(at);
  };
  const catalog = await fetch("/data/live_costumes.json").then((r) => r.json());
  const todo = ids ?? catalog.costumes.filter((c) => c.exported).map((c) => c.id);
  for (const m of stage.members.values()) stage.setVisible(m.cid, m.cid === slot);
  stage.setStage(false); // the venue and its lighting: a plain backdrop, as the first 467 were rendered
  // her foot shadow (index.json footShadow, in fes-20251031's since 2026-12-17) without the floor would be a dark
  // blob on the backdrop: out of the scene, as the venue is (update() turns it back on every frame)
  for (const m of stage.members.values()) m.shadow?.object.removeFromParent();
  // the Game quality step, whatever the page's automatic quality or data saver picked: the pictures depend only on
  // LiveStage then (scripts/check_costume_thumbs.mjs hashes it, not LiveViewer.tsx)
  Object.assign(stage, { plain: false, faces: "all", subBones: true, cloth: true, cullMembers: false });
  stage.setResolution(1);
  stage.scene.background.set("#1c2230");
  // update(t) over and over steps the cloth by 0 s, which leaves it in its reset shape (long sleeves sticking out
  // behind her): play the LEAD seconds before t, as a viewer playing into t does. Their chunks first, and t's
  // (ready: loaded, or known not to exist)
  const LEAD = 2;
  const from = t - LEAD;
  const loaded = (at) => stage.store.isReady(at) && stage.lips.ready(at) && (!stage.subBones || stage.subs.ready(at));
  for (const start = performance.now(); ; await new Promise((r) => setTimeout(r, 250))) {
    draw(from);
    draw(t);
    if (loaded(from) && loaded(t)) break;
    if (performance.now() - start > 60000) throw new Error(`the motion from ${from} to ${t} s didn't load`);
  }
  const crop = document.createElement("canvas");
  [crop.width, crop.height] = size;
  const done = [];
  const failed = [];
  for (const id of todo) {
    stage.setCast(new Map([[slot, { costume: id }]]));
    const start = performance.now();
    // the model, its textures' top mip level (a lo GLB's: deferredMip0.ts), and a frame drawn with it (textures uploaded)
    while ((stage.pendingStageModels(t).length || stage.rigsLoading() || stage.topMipsPending?.()) && performance.now() - start < 90000) {
      draw(t);
      await new Promise((r) => setTimeout(r, 250));
    }
    const m = stage.members.get(slot);
    const rig = m.ready.get(id);
    if (!rig?.model) {
      failed.push(id);
      continue;
    }
    // per costume: a venue load still in flight when the driver started shows the floor again when it settles
    stage.floor.visible = false;
    stage.grid.visible = false;
    for (let i = 0; i < 3; i++) {
      draw(t); // a few frames: textures upload, the camera's damping settles
      await new Promise((r) => requestAnimationFrame(r));
    }
    for (let k = 0; k <= LEAD * 60; k++) draw(from + k / 60); // the cloth, at 60 fps, ending at t
    const target = m.hips.clone().setY(0.84);
    const a = stage.audience.clone().setY(0).normalize();
    stage.controls.target.copy(target);
    stage.camera.position.copy(target).addScaledVector(a, 3.2).add({ x: 0, y: 0.1, z: 0 });
    stage.controls.update();
    draw(t);
    const src = stage.renderer.domElement; // read in the same task as the render (no preserveDrawingBuffer)
    const sh = src.height;
    const sw = (sh * size[0]) / size[1];
    crop.getContext("2d").drawImage(src, (src.width - sw) / 2, 0, sw, sh, 0, 0, size[0], size[1]);
    const blob = await new Promise((r) => crop.toBlob(r, "image/webp", 0.85));
    const ok = await fetch(`${receiver}/thumb/${id}`, { method: "POST", body: blob, headers: { "Content-Type": "image/webp" } })
      .then((r) => r.ok, () => false); // the receiver not running: this one fails, the rest still get their turn
    (ok ? done : failed).push(id);
    stage.unloadRig(m, id, rig); // its GPU memory: 200 costumes would not fit
  }
  return { done: done.length, failed };
};
