import { closeSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, writeFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliDecompressSync } from "node:zlib";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import type { GachaIndex } from "./src/gacha/catalog";
import { bannerShareText, escapeAttr, shareImageSize } from "./src/gacha/share";
import { READER_PARAMS, THEME_BAR, THEME_KEY } from "./src/frontPage";

const ROOT = fileURLToPath(new URL(".", import.meta.url));
/** public/'s folders that ship when the assets are remote: the scenario data, and pjsk/'s redirect page for old links */
const PUBLIC_DIRS = ["data", "pjsk"];
/** the GitHub Pages site (base /hasu-web-reader/), for the share pages' og:url and canonical link; another build (the
 * beta lane's, base /) sets VITE_SITE_ORIGIN or goes without them */
const PAGES_ORIGIN = "https://coolguy5530.github.io";
const PAGES_BASE = "/hasu-web-reader/";

/**
 * index.html's inline light-mode script (src/home/theme.ts) gets the front page's reader parameters, storage key and bar
 * colours from src/frontPage.ts, the same constants src/main.tsx and theme.ts import, so the three can't drift apart.
 */
function homeThemeScript() {
  return {
    name: "home-theme-script",
    transformIndexHtml(html: string) {
      return html.replaceAll("__HOME_THEME__", JSON.stringify({ readerParams: READER_PARAMS, key: THEME_KEY, bar: THEME_BAR }));
    },
  };
}

/**
 * Pages with a link preview of their own (chat apps read the tags without running the page), each the built page of
 * its app with the item's title, description and picture, which the app opens from its path:
 * - card/<series>.html (docs/card-viewer.md): cards.html with the card's name, rarity and member, gacha/og/<series>.jpg;
 * - gacha/<id>.html (docs/gacha.md, "Shared links"): gacha.html with the banner's title, period and featured cards
 *   (src/gacha/share.ts), gacha/og/banner/<id>.jpg.
 * A picture is named only once its folder has a version in assetVersions.ts (it's uploaded) and at an absolute
 * address; until then the pages keep the template's. The dev server answers these paths with the template.
 */
function sharePages(basePath: string, assetBaseUrl: string, siteOriginEnv: string | undefined) {
  let outDir = resolve(ROOT, "dist");
  const kinds = [
    { dir: "card", template: "cards.html", path: /^(.*\/)card\/\d{7}\.html(\?.*)?$/ },
    { dir: "gacha", template: "gacha.html", path: /^(.*\/)gacha\/\d+\.html(\?.*)?$/ },
  ];
  return {
    name: "share-pages",
    configResolved(cfg: { root: string; build: { outDir: string } }) {
      outDir = resolve(cfg.root, cfg.build.outDir);
    },
    configureServer(server: { middlewares: { use: (fn: (req: { url?: string }, res: unknown, next: () => void) => void) => void } }) {
      server.middlewares.use((req, _res, next) => {
        for (const k of kinds) {
          const m = k.path.exec(req.url ?? "");
          if (m) req.url = `${m[1]}${k.template}${m[2] ?? ""}`;
        }
        next();
      });
    },
    closeBundle(this: { warn: (msg: string) => void }) {
      // every versions table: the shared one, the beta lane's (#310) and the gacha's own (gacha/og is there)
      const versions = ["assetVersions.ts", "assetVersionsBeta.ts", "assetVersionsGacha.ts"]
        .map((f) => resolve(ROOT, "src", f))
        .filter((f) => existsSync(f))
        .map((f) => readFileSync(f, "utf8"))
        .join("\n");
      const siteOrigin = (siteOriginEnv ?? (basePath === PAGES_BASE ? PAGES_ORIGIN : "")).replace(/\/+$/, "");
      const imageBase = assetBaseUrl.trim() ? assetBaseUrl.replace(/\/+$/, "") : `${siteOrigin}${basePath.replace(/\/$/, "")}/assets`;
      const pictures = (folder: string) => {
        const version = new RegExp(`"${folder}": "([0-9a-f]+)"`).exec(versions)?.[1];
        if (version && /^https?:\/\//.test(imageBase)) return (file: string) => `${imageBase}/${folder}/${file}?v=${version}`;
        this.warn(`${folder} isn't in src/assetVersions*.ts (not uploaded?) or has no absolute address: its pages keep the template's picture`);
        return null;
      };
      const write = (dir: string, template: string, pages: { name: string; title: string; description: string; image: string | null; size: [number, number] }[]) => {
        if (!existsSync(resolve(outDir, template))) return;
        const html = readFileSync(resolve(outDir, template), "utf8");
        mkdirSync(resolve(outDir, dir), { recursive: true });
        for (const p of pages) {
          const title = escapeAttr(p.title);
          const desc = escapeAttr(p.description);
          const url = siteOrigin && `${siteOrigin}${basePath}${dir}/${p.name}.html`;
          const link = url ? `\n    <meta property="og:url" content="${url}" />\n    <link rel="canonical" href="${url}" />` : "";
          // replacer functions: a name's "$&" or "$'" would be a replacement pattern in a string
          let page = html
            .replace(/<title>[^<]*<\/title>/, () => `<title>${title} — Hasunosora Archive</title>`)
            .replace(/(<meta name="description" content=")[^"]*/, (_m, a: string) => a + desc)
            .replace(/(<meta property="og:title" content=")[^"]*/, (_m, a: string) => a + title)
            .replace(/(<meta property="og:description" content=")[^"]*/, (_m, a: string) => a + desc)
            .replace(/(<meta property="og:image" content="[^"]*"\s*\/>)/, (_m, a: string) => a + link);
          if (p.image) {
            page = page
              .replace(
                /(<meta property="og:image" content=")[^"]*"\s*\/>/,
                (_m, a: string) =>
                  `${a}${p.image}" />\n    <meta property="og:image:width" content="${p.size[0]}" />\n    <meta property="og:image:height" content="${p.size[1]}" />\n    <meta property="og:image:alt" content="${title}" />`
              )
              .replace(/(<meta name="twitter:card" content=")[^"]*/, (_m, a: string) => `${a}summary_large_image`);
          }
          writeFileSync(resolve(outDir, dir, `${p.name}.html`), page);
        }
      };

      const { members, cards } = JSON.parse(readFileSync(resolve(ROOT, "public", "data", "cards.json"), "utf8")) as {
        members: Record<string, string>;
        cards: Record<string, { name: string; r: string; m: number[] }>;
      };
      const cardPicture = pictures("gacha/og");
      write("card", "cards.html", Object.entries(cards).map(([series, c]) => {
        const who = c.m.map((m) => (members[m] ?? "").replace(/\s+/g, "")).join("・");
        return {
          name: series,
          title: `${c.name} (${c.r} ${who})`,
          description: `${c.r} ${who}「${c.name}」のイラスト、ステータス、スキル、ボイス`,
          image: cardPicture?.(`${series}.jpg`) ?? null,
          size: shareImageSize([c.r]),
        };
      }));

      const index = JSON.parse(readFileSync(resolve(ROOT, "public", "data", "gacha_index.json"), "utf8")) as GachaIndex;
      const bannerPicture = pictures("gacha/og/banner");
      write("gacha", "gacha.html", index.banners.map((b) => ({
        name: String(b.id),
        ...bannerShareText(b, index),
        image: bannerPicture?.(`${b.id}.jpg`) ?? null,
        // the featured cards the catalog has, as export_gacha_og.py counts them
        size: shareImageSize(b.featured.filter((s) => index.cards[s]).map((s) => index.cards[s].r)),
      })));
    },
  };
}

/**
 * The beta's installed app (docs/standalone-app.md, phase 1; docs/beta.md, "The installed beta"): its own name and its
 * icons with a BETA band (public/*-beta.png), so a tester's phone shows it beside the site's. Its manifests and touch
 * icon are rewritten in dist/ after public/'s files are copied, and before the service worker lists them (both run last,
 * in this order).
 */
function betaApp() {
  let outDir = resolve(ROOT, "dist");
  return {
    name: "beta-app",
    configResolved(cfg: { root: string; build: { outDir: string } }) {
      outDir = resolve(cfg.root, cfg.build.outDir);
    },
    transformIndexHtml(html: string) {
      // (the Home Screen fits about 12 letters)
      return html.replace(/(<meta name="apple-mobile-web-app-title" content=")([^"]*)/, (_m, a: string, name: string) =>
        `${a}${name === "Hasu Lives" ? "Lives Beta" : "Hasu Beta"}`);
    },
    closeBundle: {
      sequential: true,
      order: "post" as const,
      handler() {
        const icons = [
          { src: "favicon-beta.png", sizes: "192x192", type: "image/png" },
          { src: "icon-beta-512.png", sizes: "512x512", type: "image/png" },
        ];
        for (const [file, name, short] of [
          ["manifest.webmanifest", "Hasunosora Archive Beta", "Hasu Beta"],
          ["live.webmanifest", "Fes×LIVE and With×MEETS in 3D — Hasunosora Archive Beta", "Hasu Lives Beta"],
        ]) {
          const path = resolve(outDir, file);
          if (!existsSync(path)) continue;
          const manifest = JSON.parse(readFileSync(path, "utf8"));
          writeFileSync(path, JSON.stringify({ ...manifest, name, short_name: short, icons }, null, 2) + "\n");
        }
        if (existsSync(resolve(outDir, "apple-touch-icon-beta.png")))
          cpSync(resolve(outDir, "apple-touch-icon-beta.png"), resolve(outDir, "apple-touch-icon.png"));
      },
    },
  };
}

export default defineConfig(({ command, mode }) => {
  const fileEnv = loadEnv(mode, ROOT, "");
  const basePath = process.env.VITE_BASE_PATH || fileEnv.VITE_BASE_PATH || "/";
  // the beta lane's build (services/beta/deploy-site.sh, docs/beta.md)
  const beta = process.env.VITE_BETA === "1";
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
      __BETA__: JSON.stringify(beta),
      __BETA_SHA__: JSON.stringify(process.env.VITE_BETA_SHA ?? ""),
    },
    // When all /assets/* come from VITE_ASSET_BASE_URL, skip copying the multi-GB local
    // public/assets/ cache into dist/ and copy only PUBLIC_DIRS and the files at public/'s top level
    // (web app manifests, icon).
    publicDir: remoteAllAssets ? false : "public",
    plugins: [
      react(),
      homeThemeScript(),
      sharePages(basePath, assetBaseUrl, process.env.VITE_SITE_ORIGIN ?? fileEnv.VITE_SITE_ORIGIN),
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
      // the service worker (sw/sw.ts; docs/asset-server.md, "Offline: the service worker"), registered by the pages when
      // the site runs installed (src/app/pwa.ts). Built last (closeBundleOrder), once the share pages and public/'s files
      // are in dist/; its list is the pages at the top and the built code (precached) and data/'s top-level indexes
      // (fetched into its data cache), never the rest of data/ (500 MB) or the share pages. On the beta's build too, after
      // betaApp has made it the beta's own app.
      beta && betaApp(),
      VitePWA({
        strategies: "injectManifest",
        srcDir: "sw",
        filename: "sw.ts",
        injectRegister: false,
        manifest: false,
        injectManifest: {
          globPatterns: ["*.{html,webmanifest,png,ico}", "static/**/*.{js,css,wasm}", "data/*.json"],
          // the other app's icons (betaApp): the site's manifest names icon-512.png, the beta's icon-beta-512.png
          globIgnores: beta ? ["icon-512.png", "apple-touch-icon-beta.png"] : ["*beta*.png"],
          // the largest file is data/catalog.json, 2.4 MB (2026-12-27)
          maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        },
        integration: { closeBundleOrder: "post" },
      }),
    ],
    // (the campus walk's navmesh builds in a module worker that imports recast-navigation's wasm: src/campus/paths.ts;
    // the library asks to stay out of Vite's pre-bundling, which would lose its wasm file)
    worker: { format: "es" },
    // (recast's init() falls back to importing its default build, the .wasm inlined as base64 (729 kB): the campus passes
    // the separate-file build instead, src/campus/recast.ts, and the fallback is pointed at it too, so only one is built)
    resolve: { alias: [{ find: /^@recast-navigation\/wasm$/, replacement: "@recast-navigation/wasm/wasm" }] },
    optimizeDeps: { exclude: ["recast-navigation", "@recast-navigation/core", "@recast-navigation/generators", "@recast-navigation/wasm"] },
    build: {
      assetsDir: "static",
      rollupOptions: {
        input: {
          main: fileURLToPath(new URL("./index.html", import.meta.url)),
          live: fileURLToPath(new URL("./live.html", import.meta.url)),
          characters: fileURLToPath(new URL("./characters.html", import.meta.url)),
          gacha: fileURLToPath(new URL("./gacha.html", import.meta.url)),
          cards: fileURLToPath(new URL("./cards.html", import.meta.url)),
          // the service worker's page for a page it has no copy of offline (sw/sw.ts); built for its %BASE_URL% link
          offline: fileURLToPath(new URL("./offline.html", import.meta.url)),
          // the card collection and the calendar are beta only for now (the live site's first gacha release has the card
          // view, not the collection: the user, 2026-12-21); a dev server serves them either way
          ...(beta
            ? {
                collection: fileURLToPath(new URL("./collection.html", import.meta.url)),
                calendar: fileURLToPath(new URL("./calendar.html", import.meta.url)),
              }
            : {}),
          // School Idol Stage, the card game (docs/school-idol-stage.md): the beta's only
          ...(beta ? { stage: fileURLToPath(new URL("./stage.html", import.meta.url)) } : {}),
          // the campus walk (docs/campus.md): the beta's only until the user releases it
          // and its Unity version, the full campus from the bucket's campus-web/ (docs/campus.md, "The full campus")
          ...(beta
            ? {
                campus: fileURLToPath(new URL("./campus.html", import.meta.url)),
                "campus-full": fileURLToPath(new URL("./campus-full.html", import.meta.url)),
              }
            : {}),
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
