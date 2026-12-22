import { closeSync, cpSync, existsSync, openSync, readFileSync, readSync, readdirSync } from "node:fs";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliDecompressSync } from "node:zlib";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

const ROOT = fileURLToPath(new URL(".", import.meta.url));
/** public/'s folders that ship when the assets are remote: the scenario data, and pjsk/'s redirect page for old links */
const PUBLIC_DIRS = ["data", "pjsk"];

/** The site's characters.html while the character viewer is the beta's only: it's coming back, and the way home. */
function charactersPlaceholder(base: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Characters in 3D — Hasunosora Archive</title>
<style>
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #0b0f14;
    color: #e8edf2; font: 16px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; text-align: center; padding: 24px; }
  a { color: #9db8ff; }
</style>
</head>
<body>
<main>
<p>The character viewer is coming back soon.</p>
<p><a href="${base}">Hasunosora Archive</a></p>
</main>
</body>
</html>
`;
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
      {
        // links to the character viewer shared while it was on the site (2026-12-21) get a page, not GitHub's 404,
        // while only the beta builds the viewer (above)
        name: "characters-placeholder",
        apply: "build",
        generateBundle() {
          if (beta) return;
          this.emitFile({ type: "asset", fileName: "characters.html", source: charactersPlaceholder(basePath) });
        },
      },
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
          // the character viewer: the beta's only, taken back off the site on 2026-12-21 (the user: "still a lot of bugs
          // we have to fix"); a dev server serves it either way
          ...(beta ? { characters: fileURLToPath(new URL("./characters.html", import.meta.url)) } : {}),
          // the campus walk (docs/campus.md): the beta's only until the user releases it
          ...(beta ? { campus: fileURLToPath(new URL("./campus.html", import.meta.url)) } : {}),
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
