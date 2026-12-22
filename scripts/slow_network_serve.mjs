// The deployed site on a slow phone network, locally (#193): a production build and a stand-in for the asset signer over
// HTTP/2 + TLS, every response sharing one link of `--kbps`, each waiting `--rtt` ms for its first byte. It shapes the
// network for any browser, so iOS Safari in the simulator gets the same link as Chrome (docs/dev-environment.md).
//
//   VITE_ASSET_BASE_URL=https://127.0.0.1:5293/a npx vite build --outDir .inspect-tmp/slow-network/dist
//   node scripts/slow_network_serve.mjs --dist .inspect-tmp/slow-network/dist --kbps 1600 --rtt 150 --probe
//
// /a/<path> answers 302 -> /s/<path>, as the signer redirects to the signed bucket URL; /s/<path> serves the shared
// store's file (the main checkout's public/assets/) with the bucket's CORS, Cache-Control and encoding (GLB / JSON / chunks); the
// build's files get GitHub Pages' (max-age=600, gzip). `--probe` puts scripts/slow_network_probe.js first in index.html;
// it posts the page's audio events to /__log. `--out` gets requests.jsonl (every response: when, how long, bytes, aborted)
// and page.jsonl, emptied at start; the TLS key and certificate are made there once (trust cert.pem in the simulator:
// `xcrun simctl keychain <udid> add-root-cert cert.pem`).
import http2 from "node:http2";
import { execFileSync } from "node:child_process";
import { readFileSync, statSync, existsSync, appendFileSync, writeFileSync, mkdirSync, openSync, writeSync, closeSync } from "node:fs";
import { homedir } from "node:os";
import { join, extname, normalize, dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompress, gzip as gzipAsync, constants as zlibConstants } from "node:zlib";
import { promisify } from "node:util";

// zlib's thread pool (4 by default) compresses the bodies: with eleven costumes' Brotli in it, a small JSON's gzip would
// wait seconds for a thread, a delay no CDN serving stored files has. (Read when the pool starts: before any async work.)
process.env.UV_THREADPOOL_SIZE ??= "32";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((a, v, i, all) => (v.startsWith("--") ? [...a, [v.slice(2), all[i + 1]?.startsWith("--") ? "1" : all[i + 1] ?? "1"]] : a), [])
);
const dist = args.dist;
const assets = args.assets ?? join(homedir(), "github/hasu-web-reader/public/assets");
// `--overlay <dir>`: a file at the same path under it is served instead of the store's (a re-export tried before uploading)
const overlay = args.overlay ? resolve(args.overlay) : null;
const port = Number(args.port ?? 5293);
const out = args.out ?? ".inspect-tmp/slow-network";
const RATE = (Number(args.kbps ?? 0) * 1000) / 8; // bytes/s; 0 = not shaped
const RTT = Number(args.rtt ?? 0);
const PROBE = Boolean(args.probe);
if (!dist) throw new Error("--dist <production build> is required");
mkdirSync(out, { recursive: true });
const keyFile = join(out, "key.pem");
const certFile = join(out, "cert.pem");
if (!existsSync(certFile)) {
  // iOS wants the address in subjectAltName
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", keyFile, "-out", certFile, "-days", "90",
    "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1,DNS:localhost", "-addext", "extendedKeyUsage=serverAuth"], { stdio: "ignore" });
}
const probeFile = join(dirname(fileURLToPath(import.meta.url)), "slow_network_probe.js");
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".webm": "audio/webm",
  ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".glb": "model/gltf-binary", ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".flac": "audio/flac",
  ".woff2": "font/woff2", ".svg": "image/svg+xml", ".ktx2": "image/ktx2", ".mp4": "video/mp4", ".ico": "image/x-icon" };
const reqLog = join(out, "requests.jsonl");
const pageLog = join(out, "page.jsonl");
writeFileSync(reqLog, "");
writeFileSync(pageLog, "");
const pcmFile = join(out, "pcm.raw");
writeFileSync(pcmFile, "");
const t0 = Date.now();

const brotli = promisify(brotliCompress);
const gzipBuf = promisify(gzipAsync);
const bodies = new Map();
/** What the bucket stores gzip-encoded (glb_brotli.py stored_gzipped: is_chunk, is_mv_bin): a live's chunks, the MV data. */
const STORED_GZIP = /\/live\/[^/]+\/(motion|lip|sub)\/chunk_[^/]*\.bin$|\/pjsk\/mv\/[^/]+\/(motion|face|camera|stage)\/.*\.bin$/;
/**
 * A file's body as served, compressed once and kept. Off the event loop (zlib's thread pool): Brotli at quality 11 takes
 * seconds a costume, and done synchronously it held every response on the link (105-ep6-part6's eleven costumes: 25 s
 * without a byte sent, long enough for Safari to fail the BGM's fetch, 2026-12-19).
 */
function body(file, gzip) {
  const key = `${file}|${gzip}`;
  let b = bodies.get(key);
  if (!b) {
    b = (async () => {
      const raw = readFileSync(file);
      if (!gzip || (raw[0] === 0x1f && raw[1] === 0x8b)) return raw;
      // GLBs as the bucket stores them since #196 (Brotli, quality 11; one the store kept Brotli-encoded as is), other
      // files gzip-encoded (the store keeps some as stored)
      if (file.endsWith(".glb")) {
        if (raw.subarray(0, 4).toString("latin1") !== "glTF") return raw;
        return brotli(raw, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 11, [zlibConstants.BROTLI_PARAM_LGWIN]: 24 } });
      }
      return gzipBuf(raw, { level: STORED_GZIP.test(file) ? 9 : 6 });
    })();
    bodies.set(key, b);
  }
  return b;
}

/** How a body from body() is encoded. */
const encodingOf = (file, buf) => (buf[0] === 0x1f && buf[1] === 0x8b ? "gzip" : file.endsWith(".glb") ? "br" : "gzip");

// What node queues for a stream counts against the session's maxSessionMemory (10 MB), and over it node refuses every
// new stream (RST_STREAM ENHANCE_YOUR_CALM, then GOAWAY: Chrome's ERR_HTTP2_PROTOCOL_ERROR). Unshaped, one write of the
// whole of a live's 143 MB audio.m4a did that to every other fetch of the page (2026-12-21), so a response goes out a
// piece at a time and stops while its stream's buffer is full (and the server allows the session more, below).
const PIECE = 64 * 1024;
/** Hands up to `n` more bytes of `s` to its stream; returns how many it took. */
function pump(s, n) {
  let sent = 0;
  n = Math.min(n, s.buf.length - s.pos);
  while (sent < n && !s.blocked && !s.res.destroyed) {
    const chunk = s.buf.subarray(s.pos, s.pos + Math.min(n - sent, PIECE));
    s.pos += chunk.length;
    sent += chunk.length;
    if (!s.res.write(chunk)) {
      s.blocked = true;
      s.res.once("drain", () => {
        s.blocked = false;
        if (!RATE && active.has(s)) pump(s, Infinity); // unshaped: as fast as the browser takes it
      });
    }
  }
  if (s.pos >= s.buf.length && !s.res.destroyed) { // (reset by the browser: its "close" logs it aborted)
    active.delete(s);
    s.res.end();
    s.done(false);
  }
  return sent;
}

// One shared link: each tick, every response that can take data gets an equal share of it.
const active = new Set();
let last = performance.now();
setInterval(() => {
  const now = performance.now();
  const dt = (now - last) / 1000;
  last = now;
  const ready = [...active].filter((s) => !s.blocked);
  if (!ready.length) return;
  for (const s of ready) {
    if (RATE > 0) {
      s.credit = Math.min(s.credit + (RATE * dt) / ready.length, RATE);
      s.credit -= pump(s, Math.floor(s.credit));
    } else pump(s, Infinity);
  }
}, 10);

/** `meta.arrived`: when the request came in (ms since start), before its body was read or compressed. */
function send(res, status, headers, buf, meta) {
  const start = meta.arrived ?? Date.now() - t0;
  const log = (extra) => appendFileSync(reqLog, JSON.stringify({ t: start, ms: Date.now() - t0 - start, status, ...extra, ...meta }) + "\n");
  setTimeout(() => {
    if (res.destroyed || res.closed) return;
    res.writeHead(status, headers);
    if (!buf.length) {
      res.end();
      return log({});
    }
    const s = { res, buf, pos: 0, credit: 0, blocked: false, logged: false };
    s.done = (aborted) => {
      if (s.logged) return;
      s.logged = true;
      log({ sent: s.pos, of: buf.length, aborted });
    };
    res.on("close", () => {
      if (active.delete(s)) s.done(true);
    });
    active.add(s);
  }, RTT);
}

// maxSessionMemory (MB): a piece queued for each of the few hundred streams a live page opens would still pass node's 10
const server = http2.createSecureServer({ key: readFileSync(keyFile), cert: readFileSync(certFile), allowHTTP1: true, maxSessionMemory: 256 });
server.on("request", async (req, res) => {
  const u = new URL(req.url, "https://x");
  const cors = { "access-control-allow-origin": "*" };
  const meta = { path: decodeURIComponent(u.pathname).split("/").pop() || "/", range: req.headers.range, arrived: Date.now() - t0 };
  if (u.pathname === "/__log" && req.method === "POST") {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => {
      appendFileSync(pageLog, data.trim() + "\n");
      res.writeHead(204, cors);
      res.end();
    });
    return;
  }
  if (u.pathname === "/__pcm" && req.method === "POST") {
    // the page's rendered audio, 16-bit mono at the context's rate, each chunk at its frame (pcm.raw)
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const fd = openSync(pcmFile, "r+");
      writeSync(fd, Buffer.concat(chunks), 0, undefined, Number(req.headers["x-frame"] ?? 0) * 2);
      closeSync(fd);
      res.writeHead(204, cors);
      res.end();
    });
    return;
  }
  if (u.pathname === "/__probe.js") {
    res.writeHead(200, { "content-type": "text/javascript", "cache-control": "no-store" });
    return res.end(readFileSync(probeFile));
  }
  if (u.pathname.startsWith("/a/")) {
    return send(res, 302, { ...cors, location: `/s/${u.pathname.slice(3)}${u.search}`, "cache-control": "private, max-age=86400" }, Buffer.alloc(0), meta);
  }
  const isAsset = u.pathname.startsWith("/s/");
  let file = isAsset ? join(assets, normalize(decodeURIComponent(u.pathname.slice(3)))) : join(dist, normalize(decodeURIComponent(u.pathname)));
  const over = isAsset && overlay ? join(overlay, normalize(decodeURIComponent(u.pathname.slice(3)))) : null;
  if (over && resolve(over).startsWith(overlay + sep) && existsSync(over)) file = over;
  // only files under the two roots (it answers any page with CORS *)
  const root = over && file === over ? overlay : resolve(isAsset ? assets : dist);
  if (resolve(file) !== root && !resolve(file).startsWith(root + sep)) return send(res, 404, cors, Buffer.alloc(0), meta);
  if (!isAsset && (!existsSync(file) || statSync(file).isDirectory())) file = join(dist, "index.html");
  if (!existsSync(file) || statSync(file).isDirectory()) return send(res, 404, cors, Buffer.alloc(0), meta);
  // (a live's chunks as the bucket stores them since #302: gzip level 9, glb_brotli.py gzip_chunk; other .bin files plain)
  const gzip = isAsset ? /\.(glb|json)$/.test(file) || STORED_GZIP.test(file) : /\.(json|js|css|html)$/.test(file);
  const encoded = gzip && !(PROBE && file.endsWith("index.html"));
  let buf;
  try {
    buf = await body(file, encoded);
  } catch (e) {
    bodies.delete(`${file}|${encoded}`); // (unreadable now: read it again next time)
    console.warn(`${file}: ${e}`);
    return send(res, 500, cors, Buffer.alloc(0), meta);
  }
  if (PROBE && file.endsWith("index.html")) buf = Buffer.from(buf.toString().replace("<head>", '<head><script src="/__probe.js"></script>'));
  const head = { ...cors, "content-type": types[extname(file)] ?? "application/octet-stream",
    "cache-control": isAsset ? "public, max-age=604800" : "max-age=600", "accept-ranges": "bytes" };
  if (gzip && !(PROBE && file.endsWith("index.html"))) head["content-encoding"] = encodingOf(file, buf);
  const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range ?? "");
  if (range && !head["content-encoding"]) {
    const size = buf.length;
    const start = range[1] ? Number(range[1]) : size - Number(range[2]);
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    return send(res, 206, { ...head, "content-range": `bytes ${start}-${end}/${size}`, "content-length": end - start + 1 }, buf.subarray(start, end + 1), meta);
  }
  send(res, 200, { ...head, "content-length": buf.length }, buf, meta);
});
server.listen(port, "127.0.0.1", () => console.log(`https://127.0.0.1:${port} (${args.kbps ?? "unshaped"} kbps, ${RTT} ms) -> ${out}`));
