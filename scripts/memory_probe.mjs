// The memory probe story_memory.mjs and viewer_room_memory.mjs put in the page (addInitScript).

/** Runs in the page before its scripts: counts what WebGL and Web Audio hold (window.__memProbe). */
export function gpuTracker() {
  const GL = window.WebGL2RenderingContext;
  if (!GL) return;
  const bpp = new Map();
  const set = (names, v) => names.forEach((n) => GL[n] !== undefined && bpp.set(GL[n], v));
  set(["R8", "ALPHA", "LUMINANCE", "R8_SNORM", "R8I", "R8UI", "STENCIL_INDEX8"], 1);
  set(["RG8", "R16F", "LUMINANCE_ALPHA", "RG8I", "RG8UI", "R16I", "R16UI", "DEPTH_COMPONENT16", "RGB565", "RGBA4", "RGB5_A1"], 2);
  set(["RGB8", "SRGB8", "RGB", "RGBA8", "SRGB8_ALPHA8", "RGBA", "RGB10_A2", "R32F", "RG16F", "DEPTH_COMPONENT24", "DEPTH24_STENCIL8",
    "DEPTH_COMPONENT32F", "R11F_G11F_B10F", "RGB9_E5", "R32I", "R32UI", "RG16I", "RG16UI", "RGBA8I", "RGBA8UI", "DEPTH_COMPONENT", "DEPTH_STENCIL"], 4);
  set(["RGBA16F", "RG32F", "RGB16F", "RGBA16I", "RGBA16UI", "DEPTH32F_STENCIL8"], 8);
  set(["RGBA32F", "RGB32F", "RGBA32I", "RGBA32UI"], 16);
  // compressed: [block w, block h, bytes a block]
  const blocks = new Map();
  const astc = [[4, 4], [5, 4], [5, 5], [6, 5], [6, 6], [8, 5], [8, 6], [8, 8], [10, 5], [10, 6], [10, 8], [10, 10], [12, 10], [12, 12]];
  astc.forEach(([w, h], i) => {
    blocks.set(0x93b0 + i, [w, h, 16]);
    blocks.set(0x93d0 + i, [w, h, 16]);
  });
  for (const f of [0x83f0, 0x83f1, 0x8c4c, 0x8c4d, 0x9274, 0x9275, 0x9276, 0x9277, 0x9270, 0x9271]) blocks.set(f, [4, 4, 8]);
  for (const f of [0x83f2, 0x83f3, 0x8c4e, 0x8c4f, 0x9278, 0x9279, 0x9272, 0x9273, 0x8e8c, 0x8e8d, 0x8e8e, 0x8e8f]) blocks.set(f, [4, 4, 16]);
  const bytesFor = (fmt, w, h) => {
    const b = blocks.get(fmt);
    if (b) return Math.ceil(w / b[0]) * Math.ceil(h / b[1]) * b[2];
    return w * h * (bpp.get(fmt) ?? 4);
  };
  const CUBE = GL.TEXTURE_CUBE_MAP;
  const faceTarget = (t) => (t >= GL.TEXTURE_CUBE_MAP_POSITIVE_X && t <= GL.TEXTURE_CUBE_MAP_NEGATIVE_Z ? CUBE : t);
  const textures = new Map(); // WebGLTexture -> Map(level key -> bytes)
  const buffers = new Map(); // WebGLBuffer -> bytes
  const rbs = new Map(); // WebGLRenderbuffer -> bytes
  const state = new WeakMap();
  const st = (gl) => {
    let s = state.get(gl);
    if (!s) state.set(gl, (s = { unit: 0, tex: new Map(), buf: new Map(), rb: null }));
    return s;
  };
  const bound = (gl, target) => st(gl).tex.get(`${st(gl).unit}:${faceTarget(target)}`);
  const raw = new Map(); // WebGLTexture -> its size, when stored uncompressed (not ASTC/ETC/S3TC)
  const put = (gl, target, key, bytes, fmt, w, h) => {
    const tex = bound(gl, target);
    if (!tex) return;
    if (!textures.has(tex)) textures.set(tex, new Map());
    textures.get(tex).set(key, bytes);
    if (fmt !== undefined && !blocks.has(fmt) && key.endsWith(":0") || key === "storage" && !blocks.has(fmt)) raw.set(tex, `${w}x${h}`);
  };
  const dims = (src) => [src.videoWidth || src.naturalWidth || src.displayWidth || src.width || 0, src.videoHeight || src.naturalHeight || src.displayHeight || src.height || 0];
  const wrap = (proto, name, after) => {
    const orig = proto[name];
    if (!orig) return;
    proto[name] = function (...a) {
      const r = orig.apply(this, a);
      try {
        after(this, a);
      } catch {
        // counting only
      }
      return r;
    };
  };
  for (const proto of [WebGLRenderingContext.prototype, GL.prototype]) {
    wrap(proto, "activeTexture", (gl, [u]) => (st(gl).unit = u - gl.TEXTURE0));
    wrap(proto, "bindTexture", (gl, [t, tex]) => st(gl).tex.set(`${st(gl).unit}:${t}`, tex));
    wrap(proto, "deleteTexture", (gl, [tex]) => (textures.delete(tex), raw.delete(tex)));
    wrap(proto, "texImage2D", (gl, a) => {
      const [w, h] = a.length >= 8 ? [a[3], a[4]] : dims(a[5]);
      put(gl, a[0], `${a[0]}:${a[1]}`, bytesFor(a[2], w, h), a[2], w, h);
    });
    wrap(proto, "compressedTexImage2D", (gl, a) => put(gl, a[0], `${a[0]}:${a[1]}`, bytesFor(a[2], a[3], a[4])));
    wrap(proto, "texStorage2D", (gl, [target, levels, fmt, w, h]) => {
      let b = 0;
      for (let l = 0; l < levels; l++) b += bytesFor(fmt, Math.max(1, w >> l), Math.max(1, h >> l));
      put(gl, target, "storage", b * (target === CUBE ? 6 : 1), fmt, w, h);
    });
    wrap(proto, "texStorage3D", (gl, [target, levels, fmt, w, h, d]) => {
      let b = 0;
      for (let l = 0; l < levels; l++) b += bytesFor(fmt, Math.max(1, w >> l), Math.max(1, h >> l));
      put(gl, target, "storage", b * d);
    });
    wrap(proto, "texImage3D", (gl, a) => put(gl, a[0], `${a[0]}:${a[1]}`, bytesFor(a[2], a[3], a[4]) * a[5]));
    wrap(proto, "bindBuffer", (gl, [t, buf]) => st(gl).buf.set(t, buf));
    wrap(proto, "deleteBuffer", (gl, [buf]) => buffers.delete(buf));
    wrap(proto, "bufferData", (gl, [t, data]) => {
      const buf = st(gl).buf.get(t);
      if (buf) buffers.set(buf, typeof data === "number" ? data : data?.byteLength ?? 0);
    });
    wrap(proto, "bindRenderbuffer", (gl, [, rb]) => (st(gl).rb = rb));
    wrap(proto, "deleteRenderbuffer", (gl, [rb]) => rbs.delete(rb));
    wrap(proto, "renderbufferStorage", (gl, [, fmt, w, h]) => st(gl).rb && rbs.set(st(gl).rb, bytesFor(fmt, w, h)));
    wrap(proto, "renderbufferStorageMultisample", (gl, [, samples, fmt, w, h]) => st(gl).rb && rbs.set(st(gl).rb, bytesFor(fmt, w, h) * Math.max(1, samples)));
  }
  // decoded audio still alive
  let audioBytes = 0;
  let audioCount = 0;
  const freed = new FinalizationRegistry((b) => {
    audioBytes -= b;
    audioCount--;
  });
  const BAC = window.BaseAudioContext || window.AudioContext;
  const decode = BAC.prototype.decodeAudioData;
  BAC.prototype.decodeAudioData = function (...a) {
    return decode.apply(this, a).then((buf) => {
      const b = buf.length * buf.numberOfChannels * 4;
      audioBytes += b;
      audioCount++;
      freed.register(buf, b);
      return buf;
    });
  };
  const sum = (m) => [...m.values()].reduce((s, v) => s + v, 0);
  window.__memProbe = () => {
    const tex = [...textures.values()].reduce((s, levels) => s + sum(levels), 0);
    const rawList = [...raw.entries()].filter(([t]) => textures.has(t)).map(([t, d]) => ({ d, b: sum(textures.get(t)) }));
    const rawTex = rawList.reduce((s, x) => s + x.b, 0);
    const sizes = {};
    for (const x of rawList) sizes[x.d] = (sizes[x.d] ?? 0) + x.b / 1e6;
    const buf = sum(buffers);
    const rb = sum(rbs);
    return {
      gpuMB: (tex + buf + rb) / 1e6,
      texMB: tex / 1e6,
      rawTexMB: rawTex / 1e6, // uncompressed textures (RGBA, render targets): what GPU compression could shrink
      rawTextures: rawList.length,
      rawBySize: Object.fromEntries(Object.entries(sizes).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => [k, +v.toFixed(1)])),
      textures: textures.size,
      bufMB: buf / 1e6,
      rbMB: rb / 1e6,
      audioMB: audioBytes / 1e6,
      audioBuffers: audioCount,
    };
  };
}
