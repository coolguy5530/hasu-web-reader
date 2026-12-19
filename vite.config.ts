import { closeSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, writeFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliDecompressSync } from "node:zlib";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

const ROOT = fileURLToPath(new URL(".", import.meta.url));
/** public/'s folders that ship when the assets are remote: the scenario data, and pjsk/'s redirect page for old links */
const PUBLIC_DIRS = ["data", "pjsk"];
/** the GitHub Pages site (base /hasu-web-reader/), for the card pages' og:url and canonical link; another build (the beta
 * lane's, base /) sets VITE_SITE_ORIGIN or goes without them */
const PAGES_ORIGIN = "https://coolguy5530.github.io";
const PAGES_BASE = "/hasu-web-reader/";

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * Each card's page at its own address, card/<series>.html (docs/card-viewer.md): the built cards.html with the card's
 * name, rarity and member as the title and description and its gacha/og/ picture as the link preview (chat apps read
 * these without running the page), so a shared link shows the card. The page itself is the same app: CardsPage reads
 * the series from the path. The dev server answers card/<series>.html with cards.html.
 */
function cardPages(basePath: string, assetBaseUrl: string) {
  let outDir = resolve(ROOT, "dist");
  return {
    name: "card-pages",
    configResolved(cfg: { root: string; build: { outDir: string } }) {
      outDir = resolve(cfg.root, cfg.build.outDir);
    },
    configureServer(server: { middlewares: { use: (fn: (req: { url?: string }, res: unknown, next: () => void) => void) => void } }) {
      server.middlewares.use((req, _res, next) => {
        const m = /^(.*\/)card\/\d{7}\.html(\?.*)?$/.exec(req.url ?? "");
        if (m) req.url = `${m[1]}cards.html${m[2] ?? ""}`;
        next();
      });
    },
    closeBundle() {
      const template = resolve(outDir, "cards.html");
      if (!existsSync(template)) return;
      const html = readFileSync(template, "utf8");
      const { members, cards } = JSON.parse(readFileSync(resolve(ROOT, "public", "data", "cards.json"), "utf8")) as {
        members: Record<string, string>;
        cards: Record<string, { name: string; r: string; m: number[] }>;
      };
      const version = /"gacha\/og": "([0-9a-f]+)"/.exec(readFileSync(resolve(ROOT, "src", "assetVersions.ts"), "utf8"))?.[1];
      const siteOrigin = (process.env.VITE_SITE_ORIGIN ?? (basePath === PAGES_BASE ? PAGES_ORIGIN : "")).replace(/\/+$/, "");
      const imageBase = assetBaseUrl.trim() ? assetBaseUrl.replace(/\/+$/, "") : `${siteOrigin}${basePath.replace(/\/$/, "")}/assets`;
      mkdirSync(resolve(outDir, "card"), { recursive: true });
      for (const [series, c] of Object.entries(cards)) {
        const who = c.m.map((m) => (members[m] ?? "").replace(/\s+/g, "")).join("・");
        const title = escapeHtml(`${c.name} (${c.r} ${who})`);
        const desc = escapeHtml(`${c.r} ${who}「${c.name}」のイラスト、ステータス、スキル、ボイス`);
        const image = `${imageBase}/gacha/og/${series}.jpg${version ? `?v=${version}` : ""}`;
        const url = siteOrigin && `${siteOrigin}${basePath}card/${series}.html`;
        const link = url ? `\n    <meta property="og:url" content="${url}" />\n    <link rel="canonical" href="${url}" />` : "";
        // replacer functions: a name's "$&" or "$'" would be a replacement pattern in a string
        const page = html
          .replace(/<title>[^<]*<\/title>/, () => `<title>${title} — Hasunosora Archive</title>`)
          .replace(/(<meta name="description" content=")[^"]*/, (_m, a: string) => a + desc)
          .replace(/(<meta property="og:title" content=")[^"]*/, (_m, a: string) => a + title)
          .replace(/(<meta property="og:description" content=")[^"]*/, (_m, a: string) => a + desc)
          .replace(/(<meta property="og:image" content=")[^"]*"\s*\/>/, (_m, a: string) => `${a}${image}" />\n    <meta property="og:image:width" content="1200" />\n    <meta property="og:image:height" content="630" />${link}`)
          .replace(/(<meta name="twitter:card" content=")[^"]*/, (_m, a: string) => `${a}summary_large_image`);
        writeFileSync(resolve(outDir, "card", `${series}.html`), page);
      }
    },
  };
}

export default defineConfig(({ command, mode }) => {
  const fileEnv = loadEnv(mode, ROOT, "");
  const basePath = process.env.VITE_BASE_PATH || fileEnv.VITE_BASE_PATH || "/";
  const assetBaseUrl = process.env.VITE_ASSET_BASE_URL ?? fileEnv.VITE_ASSET_BASE_URL ?? "";
  const remotePrefixes =
    process.env.VITE_REMOTE_ASSET_PREFIXES ?? fileEnv.VITE_REMOTE_ASSET_PREFIXES ?? "";

  const remoteAllAssets =
    command === "build" && Boolean(assetBaseUrl.trim()) && !remotePrefixes.trim();

  let outDirAbs = resolve(ROOT, "dist");

  return {
    base: basePath,
    define: {
      __BUILD_ID__: JSON.stringify(Date.now().toString(36)),
      // the beta lane's build (services/beta/deploy-site.sh, docs/beta.md): the feedback button, no load reports
      __BETA__: JSON.stringify(process.env.VITE_BETA === "1"),
      __BETA_SHA__: JSON.stringify(process.env.VITE_BETA_SHA ?? ""),
    },
    // When all /assets/* come from VITE_ASSET_BASE_URL, skip copying the multi-GB local
    // public/assets/ cache into dist/ and copy only PUBLIC_DIRS and the files at public/'s top level
    // (web app manifests, icon).
    publicDir: remoteAllAssets ? false : "public",
    plugins: [
      react(),
      cardPages(basePath, assetBaseUrl),
      {
        // The local store keeps the bucket's encoded objects as stored where gcloud didn't decompress them (gzip:
        // the stage GLBs, 2026-12-16; Brotli: any GLB downloaded since GLBs are stored that way, #196): serve those
        // with their Content-Encoding, as the bucket does, so the dev server can read public/assets/
        // (VITE_ASSET_BASE_URL unset) instead of failing to parse them.
        name: "gzip-stored-assets",
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            try {
              const url = decodeURIComponent((req.url ?? "").split("?")[0]);
              const path = url.startsWith(server.config.base) ? url.slice(server.config.base.length - 1) : url;
              const file = resolve(ROOT, "public", `.${path}`);
              if (file.startsWith(resolve(ROOT, "public", "assets") + sep) && /\.(glb|json)$/.test(path) && existsSync(file)) {
                const head = Buffer.alloc(4);
                const fd = openSync(file, "r");
                const n = readSync(fd, head, 0, 4, 0);
                closeSync(fd);
                if (head[0] === 0x1f && head[1] === 0x8b) res.setHeader("Content-Encoding", "gzip");
                // (Brotli has no magic: a GLB that isn't one as is). Browsers ask for br only over HTTPS: decode it here
                // for a request that didn't (a phone on the LAN over plain http)
                else if (n === 4 && path.endsWith(".glb") && head.toString("latin1") !== "glTF") {
                  if (/\bbr\b/.test(String(req.headers["accept-encoding"] ?? ""))) res.setHeader("Content-Encoding", "br");
                  else {
                    res.setHeader("Content-Type", "model/gltf-binary");
                    res.end(brotliDecompressSync(readFileSync(file)));
                    return;
                  }
                }
              }
            } catch {
              // a malformed URL: Vite answers it
            }
            next();
          });
        },
      },
      remoteAllAssets && {
        name: "copy-public-without-assets",
        configResolved(cfg) {
          outDirAbs = resolve(cfg.root, cfg.build.outDir);
        },
        closeBundle() {
          for (const dir of PUBLIC_DIRS) {
            const src = resolve(ROOT, "public", dir);
            if (existsSync(src)) cpSync(src, resolve(outDirAbs, dir), { recursive: true });
          }
          for (const f of readdirSync(resolve(ROOT, "public"), { withFileTypes: true })) {
            if (f.isFile()) cpSync(resolve(ROOT, "public", f.name), resolve(outDirAbs, f.name));
          }
        },
      },
    ],
    build: {
      assetsDir: "static",
      rollupOptions: {
        input: {
          main: fileURLToPath(new URL("./index.html", import.meta.url)),
          live: fileURLToPath(new URL("./live.html", import.meta.url)),
          characters: fileURLToPath(new URL("./characters.html", import.meta.url)),
          gacha: fileURLToPath(new URL("./gacha.html", import.meta.url)),
          cards: fileURLToPath(new URL("./cards.html", import.meta.url)),
          calendar: fileURLToPath(new URL("./calendar.html", import.meta.url)),
        },
      },
    },
    server: {
      port: 5173,
      host: true,
      watch: {
        ignored: ["**/.inspect-tmp/**", "**/data-inspect/**", "**/data_cache/**"],
      },
    },
  };
});
