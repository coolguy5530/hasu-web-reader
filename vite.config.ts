import { closeSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, writeFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliDecompressSync } from "node:zlib";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import type { GachaIndex } from "./src/gacha/catalog";
import { bannerShareText, escapeAttr } from "./src/gacha/share";

const ROOT = fileURLToPath(new URL(".", import.meta.url));
/** public/'s folders that ship when the assets are remote: the scenario data, and pjsk/'s redirect page for old links */
const PUBLIC_DIRS = ["data", "pjsk"];
/** the GitHub Pages site (base /hasu-web-reader/), for the share pages' og:url and canonical link; another build (the
 * beta lane's, base /) sets VITE_SITE_ORIGIN or goes without them */
const PAGES_ORIGIN = "https://coolguy5530.github.io";
const PAGES_BASE = "/hasu-web-reader/";

/**
 * Each gacha banner at its own address, gacha/<id>.html (docs/gacha.md, "Shared links"): the built gacha.html with the
 * banner's title, period and featured cards as its title and description and its gacha/og/banner/ picture as the link
 * preview (chat apps read these without running the page), so a shared link shows the banner. The picture is named only
 * once its folder has a version in assetVersions.ts (it's uploaded) and at an absolute address; until then the pages
 * keep gacha.html's own. The page is the same
 * app: GachaPage reads the banner from the path. The dev server answers gacha/<id>.html with gacha.html.
 */
function gachaPages(basePath: string, assetBaseUrl: string, siteOriginEnv: string | undefined) {
  let outDir = resolve(ROOT, "dist");
  return {
    name: "gacha-pages",
    configResolved(cfg: { root: string; build: { outDir: string } }) {
      outDir = resolve(cfg.root, cfg.build.outDir);
    },
    configureServer(server: { middlewares: { use: (fn: (req: { url?: string }, res: unknown, next: () => void) => void) => void } }) {
      server.middlewares.use((req, _res, next) => {
        const m = /^(.*\/)gacha\/\d+\.html(\?.*)?$/.exec(req.url ?? "");
        if (m) req.url = `${m[1]}gacha.html${m[2] ?? ""}`;
        next();
      });
    },
    closeBundle(this: { warn: (msg: string) => void }) {
      const template = resolve(outDir, "gacha.html");
      if (!existsSync(template)) return;
      const html = readFileSync(template, "utf8");
      const index = JSON.parse(readFileSync(resolve(ROOT, "public", "data", "gacha_index.json"), "utf8")) as GachaIndex;
      const version = /"gacha\/og\/banner": "([0-9a-f]+)"/.exec(readFileSync(resolve(ROOT, "src", "assetVersions.ts"), "utf8"))?.[1];
      const siteOrigin = (siteOriginEnv ?? (basePath === PAGES_BASE ? PAGES_ORIGIN : "")).replace(/\/+$/, "");
      const imageBase = assetBaseUrl.trim() ? assetBaseUrl.replace(/\/+$/, "") : `${siteOrigin}${basePath.replace(/\/$/, "")}/assets`;
      const withImage = Boolean(version) && /^https?:\/\//.test(imageBase);
      if (!withImage) this.warn("gacha/og/banner isn't in assetVersions.ts (not uploaded?) or has no absolute address: the banner pages keep gacha.html's picture");
      mkdirSync(resolve(outDir, "gacha"), { recursive: true });
      for (const banner of index.banners) {
        const text = bannerShareText(banner, index);
        const title = escapeAttr(text.title);
        const desc = escapeAttr(text.description);
        const image = `${imageBase}/gacha/og/banner/${banner.id}.jpg?v=${version}`;
        const url = siteOrigin && `${siteOrigin}${basePath}gacha/${banner.id}.html`;
        const link = url ? `\n    <meta property="og:url" content="${url}" />\n    <link rel="canonical" href="${url}" />` : "";
        // replacer functions: a title's "$&" or "$'" would be a replacement pattern in a string
        let page = html
          .replace(/<title>[^<]*<\/title>/, () => `<title>${title} — Hasunosora Archive</title>`)
          .replace(/(<meta name="description" content=")[^"]*/, (_m, a: string) => a + desc)
          .replace(/(<meta property="og:title" content=")[^"]*/, (_m, a: string) => a + title)
          .replace(/(<meta property="og:description" content=")[^"]*/, (_m, a: string) => a + desc)
          .replace(/(<meta property="og:image" content="[^"]*"\s*\/>)/, (_m, a: string) => a + link);
        if (withImage) {
          page = page
            .replace(
              /(<meta property="og:image" content=")[^"]*"\s*\/>/,
              (_m, a: string) =>
                `${a}${image}" />\n    <meta property="og:image:width" content="1200" />\n    <meta property="og:image:height" content="630" />\n    <meta property="og:image:alt" content="${title}" />`
            )
            .replace(/(<meta name="twitter:card" content=")[^"]*/, (_m, a: string) => `${a}summary_large_image`);
        }
        writeFileSync(resolve(outDir, "gacha", `${banner.id}.html`), page);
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
      gachaPages(basePath, assetBaseUrl, process.env.VITE_SITE_ORIGIN ?? fileEnv.VITE_SITE_ORIGIN),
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
          gacha: fileURLToPath(new URL("./gacha.html", import.meta.url)),
          cards: fileURLToPath(new URL("./cards.html", import.meta.url)),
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
