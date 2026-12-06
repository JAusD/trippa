import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";

/**
 * Lokaler Modus ohne Firebase: liefert die JSON-Dateien aus TRIPPA_DATA_DIR (Standard ../data)
 * unter /api/trips und /api/trips/<id>. Nur für den Entwicklungsserver auf diesem Rechner.
 */
function localData(): Plugin {
  const dir = resolve(process.env.TRIPPA_DATA_DIR ?? resolve(__dirname, "..", "data"));
  return {
    name: "trippa-local-data",
    configureServer(server) {
      server.middlewares.use("/api/trips", async (req, res) => {
        try {
          const id = (req.url ?? "/").replace(/^\/+|\/+$/g, "");
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          if (!id) {
            const files = (await readdir(dir).catch(() => [])).filter((f) => f.endsWith(".json"));
            const trips = [];
            for (const f of files) trips.push(JSON.parse(await readFile(resolve(dir, f), "utf8")).trip);
            res.end(JSON.stringify(trips));
            return;
          }
          if (!/^[a-z0-9-]+$/.test(id)) { res.statusCode = 400; res.end("{}"); return; }
          res.end(await readFile(resolve(dir, `${id}.json`), "utf8"));
        } catch {
          res.statusCode = 404;
          res.end("null");
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), localData()],
  server: { port: 5173 },
  build: { chunkSizeWarningLimit: 2500 },
});
