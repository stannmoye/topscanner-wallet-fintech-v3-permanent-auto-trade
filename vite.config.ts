import { jsxLocPlugin } from "@builder.io/vite-plugin-jsx-loc";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import fs from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import { publicPlatformScript } from "./server/_core/publicConfig";

// Static development and static publishing use the same public-value whitelist
// as Express. Runtime-only secrets never enter the browser bundle. Express keeps
// serving this path dynamically when the application server is selected.
function vitePluginPublicPlatformConfig(): Plugin {
  return {
    name: "arbitrade-public-platform-config",
    configureServer(server) {
      server.middlewares.use("/api/platform/config.js", (_req, res) => {
        res.setHeader("Content-Type", "application/javascript");
        res.setHeader("Cache-Control", "no-store");
        res.end(publicPlatformScript());
      });
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "api/platform/config.js", source: publicPlatformScript() });
    },
  };
}

const STAGE4_NOTIFICATION_SOUND_FILES = [
  "notification-bright-bell.wav",
  "notification-double-ping.wav",
  "notification-soft-chime.wav",
  "notification-urgent-pulse.wav",
  "notification-warm-tone.wav",
] as const;

// Stage 4 sound assets live in the repository-level public/sounds directory,
// while Vite's regular publicDir is client/public. Serve them in dev and emit
// them into the production bundle explicitly so /sounds/*.wav never falls back
// to the SPA index.html with a misleading 200 response.
function vitePluginNotificationSoundAssets(): Plugin {
  const soundDirectory = path.resolve(import.meta.dirname, "public", "sounds");
  return {
    name: "arbitrade-notification-sound-assets",
    configureServer(server) {
      server.middlewares.use("/sounds", (req, res, next) => {
        const requestPath = (req.url || "/").split("?")[0];
        const filename = requestPath.startsWith("/") ? requestPath.slice(1) : requestPath;
        if (!STAGE4_NOTIFICATION_SOUND_FILES.includes(filename as (typeof STAGE4_NOTIFICATION_SOUND_FILES)[number])) return next();
        if (req.method !== "GET" && req.method !== "HEAD") return next();
        try {
          const bytes = fs.readFileSync(path.join(soundDirectory, filename));
          res.statusCode = 200;
          res.setHeader("Content-Type", "audio/wav");
          res.setHeader("Content-Length", String(bytes.length));
          res.setHeader("Cache-Control", "public, max-age=86400");
          if (req.method === "HEAD") return res.end();
          return res.end(bytes);
        } catch {
          return next();
        }
      });
    },
    generateBundle() {
      for (const filename of STAGE4_NOTIFICATION_SOUND_FILES) {
        const sourcePath = path.join(soundDirectory, filename);
        if (!fs.existsSync(sourcePath)) throw new Error(`Missing Stage 4 notification sound asset: ${filename}`);
        this.emitFile({ type: "asset", fileName: `sounds/${filename}`, source: fs.readFileSync(sourcePath) });
      }
    },
  };
}

const plugins = [vitePluginPublicPlatformConfig(), vitePluginNotificationSoundAssets(), react(), tailwindcss(), jsxLocPlugin()];

export default defineConfig({
  plugins,
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "client", "src"),
      "@shared": path.resolve(import.meta.dirname, "shared"),
      "@assets": path.resolve(import.meta.dirname, "attached_assets"),
    },
  },
  envDir: path.resolve(import.meta.dirname),
  root: path.resolve(import.meta.dirname, "client"),
  publicDir: path.resolve(import.meta.dirname, "client", "public"),
  build: {
    outDir: path.resolve(import.meta.dirname, "dist/public"),
    emptyOutDir: true,
    rollupOptions: {
      output: {
        // Group third-party modules into a small, cycle-free set of chunks.
        //
        // React must stay in the same chunk as the libraries that consume it
        // (recharts -> d3 / victory-vendor). Splitting React apart from those
        // produced a circular chunk dependency: the React chunk needed an interop
        // helper Rollup emitted into the charts chunk, while the charts chunk
        // needed React, which threw "ReferenceError: Cannot access 'S' before
        // initialization" on first evaluation and blanked every route. So the
        // React ecosystem stays together in `vendor`.
        //
        // React-free heavy leaves below (crypto, OCR, face/biometric engines) are
        // only reached from lazily-loaded workspaces. They never import React and
        // React never imports them, so a separate `vendor-heavy` chunk cannot form
        // a cycle, and the first paint no longer downloads them.
        manualChunks(id) {
          if (!id.includes("/node_modules/")) return undefined;
          if (/[\\/]node_modules[\\/](ethers|@scure|@noble|bitcoinjs-lib|bip39|bech32|bs58|base-x|tiny-secp256k1|@vladmandic|tesseract\.js|@mediapipe|mrz)[\\/]/.test(id)) {
            return "vendor-heavy";
          }
          return "vendor";
        },
      },
    },
  },
  server: {
    host: true,
    allowedHosts: ["localhost", "127.0.0.1"],
    fs: {
      strict: true,
      deny: ["**/.*"],
    },
  },
});
