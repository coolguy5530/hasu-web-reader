// Page side of recon_render_server.mjs: evaluated in the viewer once window.__liveStage is up, and its venue's screens
// where it has any (none in the MRS concerts: the uv pass then finds no screen).
// Sets window.__recon = { describe, info, render(request) } (request and passes: recon_render_server.mjs).
(async () => {
  const s = window.__liveStage;
  // the viewer's own three.js module (the same instance, so the renderer treats our materials as its own)
  const url = performance.getEntriesByType("resource").map((e) => e.name).find((n) => /\/\.vite\/deps\/three\.js(\?|$)/.test(n));
  if (!url) throw new Error("the viewer's three.js module isn't in the page's resources");
  const THREE = await import(url);
  const gl = s.renderer.getContext();

  const screens = [];
  s.v.screens?.venueGroup.traverse((o) => { if (o.isMesh) screens.push(o); }); // none where the venue has no screens
  const screenSet = new Set(screens);

  // vertex stage shared by the passes: skinning, morphs, instancing and batching as three's own materials do
  const VERT = `
    #include <common>
    #include <batching_pars_vertex>
    #include <morphtarget_pars_vertex>
    #include <skinning_pars_vertex>
    varying vec2 vUv;
    varying float vDepth;
    void main() {
      vUv = uv;
      #include <batching_vertex>
      #include <skinbase_vertex>
      #include <begin_vertex>
      #include <morphtarget_vertex>
      #include <skinning_vertex>
      #include <project_vertex>
      vDepth = -mvPosition.z;
    }`;
  const material = (frag, side) => new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: frag, side });
  // 16-bit u and v, 1 + 65534 × uv (0: no screen)
  const UV_FRAG = `
    varying vec2 vUv;
    varying float vDepth;
    void main() {
      vec2 q = floor(clamp(vUv, 0.0, 1.0) * 65534.0 + 1.5);
      vec2 hi = floor(q / 256.0);
      vec2 lo = q - hi * 256.0;
      gl_FragColor = vec4(hi.x, lo.x, hi.y, lo.y) / 255.0;
    }`;
  const BLACK_FRAG = `void main() { gl_FragColor = vec4(0.0); }`;
  const WHITE_FRAG = `void main() { gl_FragColor = vec4(1.0); }`;
  // float32 view depth, little-endian bytes
  const DEPTH_FRAG = `
    varying vec2 vUv;
    varying float vDepth;
    void main() {
      uint b = floatBitsToUint(vDepth);
      gl_FragColor = vec4(float(b & 255u), float((b >> 8) & 255u), float((b >> 16) & 255u), float(b >> 24)) / 255.0;
    }`;
  const cache = new Map();
  const passMaterial = (frag, side) => {
    const key = `${frag}:${side}`;
    if (!cache.has(key)) cache.set(key, material(frag, side));
    return cache.get(key);
  };
  const white = new THREE.MeshBasicMaterial({ color: 0xffffff });

  const isSeeThrough = (m) => !m || m.transparent || m.blending === THREE.AdditiveBlending || m.blending === THREE.CustomBlending
    || m.depthWrite === false || m.visible === false;

  /** Swap every drawable's material for the pass's (pick(obj, material) -> material | null to hide), run f, restore. */
  function withMaterials(pick, f) {
    const saved = [];
    s.scene.traverse((o) => {
      if (!(o.isMesh || o.isPoints || o.isLine || o.isSprite)) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      const next = mats.map((m) => pick(o, m));
      saved.push([o, o.material, o.visible]);
      if (next.every((m) => m === null)) o.visible = false;
      else o.material = Array.isArray(o.material) ? next.map((m) => m ?? passMaterial(BLACK_FRAG, THREE.FrontSide)) : next[0];
    });
    try {
      return f();
    } finally {
      for (const [o, m, v] of saved) {
        o.material = m;
        o.visible = v;
      }
    }
  }

  // The viewer's own loop keeps posing at its clock's time and drops motion chunks far from it: only ours pose now.
  const realUpdate = (s.__realUpdate ??= s.update.bind(s)); // once, if this script is evaluated again
  let ours = false;
  s.update = (...a) => (ours ? realUpdate(...a) : undefined);
  s.needsUpdate = () => false; // it also prefetches chunks at its own time
  const update = (t) => {
    ours = true;
    try {
      realUpdate(t);
    } finally {
      ours = false;
    }
  };

  async function pose(t) {
    update(t);
    const started = performance.now();
    while (!(s.store.isReady(t) && s.rigsLoading() === 0 && !s.pendingStageModels(t).length)) {
      if (performance.now() - started > 120000) throw new Error(`t=${t}: motion or costumes didn't load`);
      await new Promise((r) => setTimeout(r, 100));
      update(t);
    }
    update(t);
  }

  function setCamera(req) {
    const c = s.camera;
    c.position.fromArray(req.position);
    c.quaternion.fromArray(req.quaternion);
    c.fov = req.fov;
    c.aspect = s.renderer.domElement.width / s.renderer.domElement.height;
    c.updateProjectionMatrix();
    c.updateMatrixWorld(true);
  }

  function read() {
    const w = s.renderer.domElement.width, h = s.renderer.domElement.height;
    const buf = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    return encode(buf);
  }

  function encode(buf) {
    let out = "";
    for (let i = 0; i < buf.length; i += 0x8000) out += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    return btoa(out);
  }

  // passes draw into their own target: the canvas has no alpha (the encodings need all four bytes) and is multisampled
  let target = null;
  function drawPass(pick) {
    const w = s.renderer.domElement.width, h = s.renderer.domElement.height;
    if (!target || target.width !== w || target.height !== h) {
      target?.dispose();
      target = new THREE.WebGLRenderTarget(w, h, { type: THREE.UnsignedByteType, samples: 0, depthBuffer: true });
    }
    return withMaterials(pick, () => {
      s.scene.updateMatrixWorld(true);
      s.prepareView(s.camera);
      const r = s.renderer;
      const clear = r.getClearColor(new THREE.Color()), alpha = r.getClearAlpha();
      const background = s.scene.background, fog = s.scene.fog;
      s.scene.background = null;
      s.scene.fog = null;
      r.setRenderTarget(target);
      r.setClearColor(0x000000, 0);
      r.clear(true, true, true);
      try {
        r.render(s.scene, s.camera);
        const buf = new Uint8Array(w * h * 4);
        r.readRenderTargetPixels(target, 0, 0, w, h, buf);
        return encode(buf);
      } finally {
        r.setRenderTarget(null);
        r.setClearColor(clear, alpha);
        s.scene.background = background;
        s.scene.fog = fog;
      }
    });
  }

  return {
    describe: () => `${s.renderer.domElement.width}x${s.renderer.domElement.height}, ${screens.length} venue screens`,
    info: () => ({ timelines: s.index.timelines, duration: s.index.duration, screens: screens.map((m) => m.name),
      size: [s.renderer.domElement.width, s.renderer.domElement.height] }),
    /** The members on stage at t: [cid, hips x, y, z] (three.js space). */
    async members(t) {
      await pose(t);
      const out = [];
      for (const [cid, m] of s.members) if (m.drawn) out.push([cid, ...m.hips.toArray()]);
      return out;
    },
    /** The members' humanoid joints at t, by name (Hips, Spine, Chest, UpperChest, Neck, Head, Left/Right UpperLeg,
     *  LowerLeg, Foot, Toes, Shoulder, UpperArm, LowerArm, Hand, Eye): [cid, {name: [x, y, z]}] in three.js space. */
    async joints(t) {
      await pose(t);
      s.scene.updateMatrixWorld(true);
      const out = [];
      const v = new THREE.Vector3();
      for (const [cid, m] of s.members) {
        const bones = m.active?.solver?.av?.bones;
        if (!m.drawn || !bones) continue;
        const j = {};
        for (const [name, idx] of Object.entries(bones)) {
          const n = m.active.nodes[idx];
          if (n) j[name] = n.getWorldPosition(v).toArray();
        }
        out.push([cid, j]);
      }
      return out;
    },
    async render(req) {
      await pose(req.t);
      setCamera(req);
      if (req.pass === "color") {
        const swap = req.white ? (o, m) => (screenSet.has(o) ? white : m) : (o, m) => m;
        return withMaterials(swap, () => {
          s.renderOnce();
          return read();
        });
      }
      if (req.pass === "uv") { // static: without the members, as the depth pass
        return drawPass((o, m) => (isSeeThrough(m) || (req.static && o.isSkinnedMesh) ? null
          : screenSet.has(o) ? passMaterial(UV_FRAG, m.side) : passMaterial(BLACK_FRAG, m.side)));
      }
      if (req.pass === "members") { // the members alone, white (their recorded outline)
        return drawPass((o, m) => (o.isSkinnedMesh && !isSeeThrough(m) ? passMaterial(WHITE_FRAG, m.side) : null));
      }
      if (req.pass === "depth") {
        // static: without the members (their recorded positions can differ from the broadcast's)
        return drawPass((o, m) => (isSeeThrough(m) || (req.static && o.isSkinnedMesh) ? null : passMaterial(DEPTH_FRAG, m.side)));
      }
      throw new Error(`unknown pass ${req.pass}`);
    },
  };
})().then((r) => { window.__recon = r; return true; });
