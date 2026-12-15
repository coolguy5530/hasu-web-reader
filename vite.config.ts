import { cpSync, existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

const ROOT = fileURLToPath(new URL(".", import.meta.url));
/** public/'s folders that ship when the assets are remote: the scenario data, and pjsk/'s redirect page for old links */
const PUBLIC_DIRS = ["data", "pjsk"];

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
    define: { __BUILD_ID__: JSON.stringify(Date.now().toString(36)) },
    // When all /assets/* come from VITE_ASSET_BASE_URL, skip copying the multi-GB local
    // public/assets/ cache into dist/ and copy only PUBLIC_DIRS and the files at public/'s top level
    // (web app manifests, icon).
    publicDir: remoteAllAssets ? false : "public",
    plugins: [
      react(),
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
        },
      },
    },
    server: {
      port: 5173,
      host: true,
      // NO_HMR=1 for scripts/render_story.ts: an edit mid-render would hot-reload the render page
      hmr: process.env.NO_HMR ? false : undefined,
      watch: {
        ignored: ["**/.inspect-tmp/**", "**/data-inspect/**", "**/data_cache/**"],
      },
    },
  };
});
