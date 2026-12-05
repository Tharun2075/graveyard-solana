import { defineConfig } from "vite";

// Static site: index.html + src/ -> dist/. public/ (data, sample wallet, _routes.json, icons) is copied as is.
// The engine runs in a module web worker (src/worker.ts). No secret is read here; the key lives only in the
// Cloudflare Pages Function (functions/api/token-ohlcv.ts) environment.
export default defineConfig({
  esbuild: { jsx: "automatic", jsxImportSource: "preact" },
  worker: { format: "es" },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022",
    assetsInlineLimit: 0,
    reportCompressedSize: false,
  },
  preview: { port: 4173, strictPort: false },
});
