import { cpSync, existsSync } from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";

const publicRoot = path.resolve(import.meta.dirname, "public");
const clientOutDir = path.resolve(import.meta.dirname, "dist/client");
const staticAssets = ["sw.js", "manifest.webmanifest", "icons"] as const;

function copyPwaStaticAssets(): Plugin {
  return {
    name: "copy-pwa-static-assets",
    closeBundle() {
      for (const name of staticAssets) {
        const from = path.join(publicRoot, name);
        if (!existsSync(from)) continue;
        cpSync(from, path.join(clientOutDir, name), { recursive: true });
      }
    },
  };
}

export default defineConfig({
  root: publicRoot,
  publicDir: false,
  plugins: [copyPwaStaticAssets()],
  build: {
    outDir: clientOutDir,
    emptyOutDir: true,
    sourcemap: true,
  },
});
