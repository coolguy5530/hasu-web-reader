// A local folder standing in for the beta bucket (createStorage() in gcp.mjs), for running hasu-beta and hasu-admin on
// this machine: BETA_LOCAL_DIR=<folder> with the build under <folder>/site/ (docs/beta.md, "Trying it locally").
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { dirname, extname, join, relative, sep } from "node:path";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
};

export function createDirStorage(root) {
  const file = (name) => join(root, ...name.split("/"));
  async function get(name) {
    try {
      const [body, s] = await Promise.all([readFile(file(name)), stat(file(name))]);
      return new Response(body, {
        headers: { "content-type": TYPES[extname(name)] || "application/octet-stream", "x-goog-generation": String(Math.floor(s.mtimeMs * 1000)) },
      });
    } catch (e) {
      if (e.code === "ENOENT" || e.code === "EISDIR") return null;
      throw e;
    }
  }
  return {
    get,
    async getJson(name) {
      const res = await get(name);
      return res ? { data: await res.json(), generation: res.headers.get("x-goog-generation") } : null;
    },
    async put(name, body) {
      // no generation checks here: one local user
      await mkdir(dirname(file(name)), { recursive: true });
      await writeFile(file(name), body);
      return { name };
    },
    async list(prefix) {
      const out = [];
      async function walk(dir) {
        for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
          const p = join(dir, e.name);
          if (e.isDirectory()) await walk(p);
          else out.push({ name: relative(root, p).split(sep).join("/") });
        }
      }
      await walk(root);
      return out.filter((o) => o.name.startsWith(prefix)).sort((a, b) => (a.name < b.name ? -1 : 1));
    },
  };
}
