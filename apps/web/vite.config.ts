import { existsSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

/**
 * `vite preview` routing that mirrors vercel.json: prerendered pages are served from
 * {path}/index.html and every other app route gets the SPA shell (app.html, noindex).
 * Used by the E2E suite; production routing lives in vercel.json.
 */
function prerenderedPreviewRoutes(): Plugin {
  return {
    name: "drd-prerendered-preview-routes",
    configurePreviewServer(server) {
      const outDir = resolve(server.config.root, server.config.build.outDir);
      server.middlewares.use((req, _res, next) => {
        const [path, qs] = (req.url ?? "/").split("?");
        if (path !== "/" && !extname(path)) {
          let decoded = path;
          try {
            decoded = decodeURIComponent(path);
          } catch {
            /* keep raw */
          }
          const idx = resolve(join(outDir, decoded, "index.html"));
          const suffix = qs ? `?${qs}` : "";
          if (idx.startsWith(outDir + sep) && existsSync(idx)) {
            req.url = `${path.replace(/\/$/, "")}/index.html${suffix}`;
          } else if (existsSync(join(outDir, "app.html"))) {
            req.url = `/app.html${suffix}`;
          }
        }
        next();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), prerenderedPreviewRoutes()],
  server: {
    port: 5173,
  },
});
