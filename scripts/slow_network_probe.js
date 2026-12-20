// The story reader's audio, logged from inside the page (#193): every media element's events, decodeAudioData and
// buffer starts, the AudioContext's state, audio fetches, main-thread stalls and line changes, posted to /__log each
// second. scripts/slow_network_serve.mjs --probe serves it as /__probe.js, first in <head>; scripts/story_audio_report.py
// reads the log. Its AudioWorklet notes when the audio thread renders late (an underrun): wall clock against
// currentFrame, which a late render leaves behind.
(() => {
  const queue = [];
  const now = () => Math.round(performance.now());
  const short = (s) => decodeURIComponent((s || "").split("/").pop().split("?")[0]);
  const push = (e) => queue.push({ t: now(), ...e });
  // (wall: the epoch time at t = 0, to line the log up with scripts/sim_webkit_memory.py's)
  push({ ev: "boot", ua: navigator.userAgent.includes("iPhone") ? "ios" : "chrome", wall: Math.round(Date.now() - performance.now()) });
  // the page's warnings (AudioMixer's "BGM decode failed, falling back to <audio loop>" and its error)
  const origWarn = console.warn;
  console.warn = function (...a) {
    push({ ev: "warn", msg: a.map((x) => (x instanceof Error ? `${x.name}: ${x.message}` : String(x))).join(" ").slice(0, 300) });
    return origWarn.apply(this, a);
  };
  // probe-nocache in the URL: no Cache API, so assetCache.ts keeps no copies (its fetches go straight to the network)
  if (new URLSearchParams(location.search).has("probe-nocache")) {
    Object.defineProperty(window, "caches", { value: undefined, configurable: true });
    push({ ev: "probe-nocache" });
  }
  const hooked = new WeakSet();
  const hook = (el) => {
    if (hooked.has(el)) return;
    hooked.add(el);
    for (const ev of ["loadedmetadata", "canplay", "canplaythrough", "playing", "waiting", "stalled", "pause", "ended", "error", "seeking", "seeked"])
      el.addEventListener(ev, () => {
        // (story_audio_slow.mjs --manual presses Next on these; the voice element is detached, so nothing bubbles)
        if ((ev === "pause" || ev === "ended") && short(el.currentSrc || el.src).startsWith("vo_")) window.__voiceStops = (window.__voiceStops || 0) + 1;
        const b = el.buffered;
        push({ ev, src: short(el.currentSrc || el.src), ct: +el.currentTime.toFixed(3), rs: el.readyState, buf: b.length ? +b.end(b.length - 1).toFixed(2) : 0 });
      });
  };
  const srcDesc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "src");
  Object.defineProperty(HTMLMediaElement.prototype, "src", {
    ...srcDesc,
    set(v) {
      hook(this);
      if (v) push({ ev: "src=", src: short(v) });
      srcDesc.set.call(this, v);
    },
  });
  const origPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    hook(this);
    push({ ev: "play()", src: short(this.currentSrc || this.src), ct: +this.currentTime.toFixed(3), rs: this.readyState });
    return origPlay.call(this);
  };
  const origDecode = BaseAudioContext.prototype.decodeAudioData;
  BaseAudioContext.prototype.decodeAudioData = function (data, ...rest) {
    const t = now();
    const bytes = data.byteLength;
    const p = origDecode.call(this, data, ...rest);
    p.then(
      (b) => push({ ev: "decoded", bytes, ms: now() - t, dur: +b.duration.toFixed(2), rate: b.sampleRate, ch: b.numberOfChannels }),
      (e) => push({ ev: "decode-failed", bytes, err: String(e) })
    );
    return p;
  };
  const origStart = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...a) {
    push({ ev: "buffer.start", dur: +(this.buffer?.duration ?? 0).toFixed(2) });
    return origStart.apply(this, a);
  };
  const origFetch = window.fetch;
  window.fetch = function (input, init) {
    const url = typeof input === "string" ? input : input.url;
    const name = short(url);
    const audio = /\.(webm|mp3|flac)$/.test(name);
    const t = now();
    const p = origFetch.call(this, input, init);
    if (audio) {
      push({ ev: "fetch", src: name });
      p.then((r) => r.clone().arrayBuffer().then((b) => push({ ev: "fetched", src: name, ms: now() - t, bytes: b.byteLength })))
        .catch((e) => push({ ev: "fetch-failed", src: name, ms: now() - t, err: `${e?.name}: ${e?.message}` }));
    }
    return p;
  };
  // nodes the page connects to its destination, so the recorder takes them too
  const toDestination = new Set();
  const origConnect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (dest, ...rest) {
    const r = origConnect.call(this, dest, ...rest);
    if (dest instanceof AudioDestinationNode) {
      toDestination.add(this);
      if (this.context.__rec) origConnect.call(this, this.context.__rec);
    }
    return r;
  };
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const Wrapped = class extends Ctx {
    constructor(...a) {
      super(...a);
      window.__ctx = this;
      push({ ev: "ctx", rate: this.sampleRate, state: this.state, baseLatency: this.baseLatency, outputLatency: this.outputLatency });
      this.addEventListener("statechange", () => push({ ev: "ctx-state", state: this.state }));
      // audio-thread lateness: a worklet stamps Date.now() against currentFrame; when rendering falls behind the
      // device, (wall clock - audio clock) grows by the time that went out as silence (an underrun). And what the graph
      // renders: every node connected to the destination also feeds a recorder, whose PCM goes to /__pcm (digital
      // silence in the middle of a sound is a dropout: the crackle)
      const code = `class Drift extends AudioWorkletProcessor {
        constructor() { super(); this.base = null; this.n = 0; }
        process() {
          const wall = Date.now(), audio = currentFrame / sampleRate * 1000;
          if (this.base === null) this.base = wall - audio;
          if (++this.n % 375 === 0) this.port.postMessage({ d: Math.round(wall - audio - this.base), wall });
          return true;
        }
      }
      registerProcessor("drift", Drift);
      class Rec extends AudioWorkletProcessor {
        constructor() { super(); this.buf = new Float32Array(24000); this.n = 0; this.start = -1; }
        process(inputs) {
          const ch = inputs[0];
          const len = ch.length ? ch[0].length : 128;
          if (this.start < 0) this.start = currentFrame;
          for (let i = 0; i < len; i++) {
            let v = 0;
            for (let c = 0; c < ch.length; c++) v += ch[c][i];
            this.buf[this.n++] = ch.length ? v / ch.length : 0;
            if (this.n === this.buf.length) {
              this.port.postMessage({ frame: this.start, pcm: this.buf }, [this.buf.buffer]);
              this.buf = new Float32Array(24000); this.n = 0; this.start = currentFrame + i + 1;
            }
          }
          return true;
        }
      }
      registerProcessor("rec", Rec);`;
      const ctx = this;
      // Without a worklet (the page's URL has probe-lite): the site uses none, and in WebKit an AudioWorklet moves the
      // graph's rendering onto its own thread, with a JS heap of its own to collect (#193). Late renders without it, from
      // the main thread: the audio clock falls behind performance.now() by the time that didn't render, for good, so
      // sampling it every 200 ms misses none however late the timer runs (a jump of more than 20 ms is one). Only then:
      // with the worklet its own check counts them (underrun), and both would count each one twice
      if (new URLSearchParams(location.search).has("probe-lite")) {
        push({ ev: "probe-lite" });
        let clockBase = null;
        let lastLag = 0;
        let clockTicks = 0;
        this.addEventListener("statechange", () => (clockBase = null));
        setInterval(() => {
          if (ctx.state !== "running") return;
          const lag = performance.now() - ctx.currentTime * 1000;
          if (clockBase === null) {
            clockBase = lag;
            lastLag = 0;
            return;
          }
          const d = Math.round(lag - clockBase);
          if (d - lastLag > 20) push({ ev: "clock-lag", ms: d - lastLag, lag: d });
          lastLag = Math.max(lastLag, d);
          if (++clockTicks % 50 === 0) push({ ev: "clock", lag: d }); // (every 10 s: the check is alive)
        }, 200);
        return;
      }
      const start = () => {
        if (ctx.__drift) return;
        ctx.__drift = true;
        ctx.audioWorklet
          .addModule(URL.createObjectURL(new Blob([code], { type: "text/javascript" })))
          .then(() => {
            const node = new AudioWorkletNode(ctx, "drift");
            const g = ctx.createGain();
            g.gain.value = 0;
            node.connect(g).connect(ctx.destination);
            let lastD = null;
            node.port.onmessage = (m) => {
              const { d } = m.data;
              // a jump of more than 20 ms between reports (each 1 s of audio) = audio that didn't render in time
              if (lastD !== null && Math.abs(d - lastD) > 20) push({ ev: "underrun", ms: d - lastD, drift: d });
              lastD = d;
            };
            const rec = new AudioWorkletNode(ctx, "rec", { channelCount: 2, channelCountMode: "explicit" });
            const mute = ctx.createGain();
            mute.gain.value = 0;
            rec.connect(mute);
            origConnect.call(mute, ctx.destination);
            ctx.__rec = rec;
            for (const n of toDestination) if (n.context === ctx) origConnect.call(n, rec);
            push({ ev: "rec-on", frame: Math.round(ctx.currentTime * ctx.sampleRate), rate: ctx.sampleRate });
            rec.port.onmessage = (m) => {
              const f = m.data.pcm;
              const i16 = new Int16Array(f.length);
              for (let i = 0; i < f.length; i++) i16[i] = Math.max(-32768, Math.min(32767, Math.round(f[i] * 32767)));
              fetch("/__pcm", { method: "POST", body: i16.buffer, headers: { "x-frame": String(m.data.frame) } }).catch(() => {});
            };
            push({ ev: "drift-on" });
          })
          .catch((e) => push({ ev: "drift-failed", err: String(e) }));
      };
      if (this.state === "running") start();
      this.addEventListener("statechange", () => this.state === "running" && start());
    }
  };
  window.AudioContext = Wrapped;
  if (window.webkitAudioContext) window.webkitAudioContext = Wrapped;
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) push({ ev: "longtask", ms: Math.round(e.duration), at: Math.round(e.startTime) });
    }).observe({ type: "longtask", buffered: true });
  } catch {}
  // main-thread stalls, also where there's no longtask observer (Safari): gaps between 50 ms timer ticks
  let lastTick = performance.now();
  setInterval(() => {
    const n = performance.now();
    if (n - lastTick > 250) push({ ev: "stall", ms: Math.round(n - lastTick - 50) });
    lastTick = n;
  }, 50);
  // line changes, and the loading pill (#stageJpLoading: "Loading line …" until the line's stage is in or its gate gives
  // up, which is when line 1's picture shows)
  let line = "";
  let status = "";
  setInterval(() => {
    const l = new URLSearchParams(location.search).get("line") ?? "";
    if (l !== line) push({ ev: "line", line: (line = l) });
    const s = document.getElementById("stageJpLoading")?.textContent ?? "";
    if (s !== status) push({ ev: "status", text: (status = s) });
  }, 100);
  setInterval(() => {
    if (!queue.length) return;
    const body = queue.splice(0).map((e) => JSON.stringify(e)).join("\n");
    fetch("/__log", { method: "POST", body, keepalive: true }).catch(() => {});
  }, 1000);
})();
