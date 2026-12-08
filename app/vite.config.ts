import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { userInfo } from "node:os";
import type { IncomingMessage } from "node:http";
import { CaptureInbox, FileStore, ITEM_KINDS, ITEM_SCHEMAS, Trip, inboxHandler, type ItemKind } from "@trippa/shared";

/**
 * Lokaler Modus ohne Firebase: liefert die JSON-Dateien aus TRIPPA_DATA_DIR (Standard ../data)
 * unter /api/trips und /api/trips/<id>. Schreiben: PUT/DELETE /api/trips/<id>/<stages|stays|pois>/<itemId>.
 * Jeder Eintrag wird vor dem Speichern gegen das Datenmodell geprüft; updatedBy ist TRIPPA_USER oder der
 * Benutzername dieses Rechners. Nur für den Entwicklungsserver auf diesem Rechner.
 */
function localData(): Plugin {
  const dir = resolve(process.env.TRIPPA_DATA_DIR ?? resolve(__dirname, "..", "data"));
  const store = new FileStore(dir);
  const actor = process.env.TRIPPA_USER ?? userInfo().username;
  // Schreibzugriffe nacheinander, damit sich zwei gleichzeitige Änderungen an derselben Datei nicht überschreiben.
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(f: () => Promise<T>) => { const r = queue.then(f, f); queue = r.catch(() => {}); return r; };
  return {
    name: "trippa-local-data",
    configureServer(server) {
      // Eingangskorb für Plätze aus Stellplatz-Portalen (Lesezeichen, Tampermonkey, Erweiterung), siehe shared/src/inbox.ts
      const inbox = inboxHandler(new CaptureInbox(resolve(process.env.TRIPPA_INBOX_DIR ?? resolve(dir, "inbox"))));
      server.middlewares.use("/api/inbox", (req, res) => { void inbox(req, res); });
      server.middlewares.use("/api/trips", async (req, res) => {
        try {
          const id = (req.url ?? "/").replace(/^\/+|\/+$/g, "");
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          // Reisedokument: PUT /api/trips/<id> (anlegen oder ändern), DELETE /api/trips/<id> (mit allem löschen)
          if ((req.method === "PUT" || req.method === "DELETE") && /^[a-z0-9-]+$/.test(id)) {
            try {
              if (req.method === "DELETE") {
                const ok = await serial(() => store.deleteTrip(id));
                res.statusCode = ok ? 200 : 404;
                res.end("{}");
              } else {
                const body = JSON.parse(await readBody(req));
                const trip = Trip.parse({ ...body, id, updatedAt: new Date().toISOString(), updatedBy: actor });
                await serial(() => store.putTrip(trip));
                res.end(JSON.stringify(trip));
              }
            } catch (e) {
              res.statusCode = 422;
              res.end(JSON.stringify({ error: e instanceof Error ? e.message : String(e) }));
            }
            return;
          }
          if (req.method === "PUT" || req.method === "DELETE") {
            const [tid, kind, itemId] = id.split("/");
            if (!tid || !itemId || !ITEM_KINDS.includes(kind as ItemKind) || !/^[a-z0-9-]+$/.test(tid + itemId)) {
              res.statusCode = 400; res.end(JSON.stringify({ error: "Ungültiger Pfad" })); return;
            }
            try {
              if (req.method === "DELETE") {
                await serial(() => store.deleteItem(tid, kind as ItemKind, itemId));
                res.end("{}");
              } else {
                const body = JSON.parse(await readBody(req));
                const item = ITEM_SCHEMAS[kind as ItemKind].parse({ ...body, id: itemId, updatedAt: new Date().toISOString(), updatedBy: actor });
                await serial(() => store.putItem(tid, kind as ItemKind, item as never));
                res.end(JSON.stringify(item));
              }
            } catch (e) {
              res.statusCode = 422;
              res.end(JSON.stringify({ error: e instanceof Error ? e.message : String(e) }));
            }
            return;
          }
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

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((ok, fail) => {
    let s = "";
    req.on("data", (c) => (s += c));
    req.on("end", () => ok(s));
    req.on("error", fail);
  });
}

/**
 * Lokal die amtlichen Reisehinweise durchreichen, weil der Browser sie sonst wegen CORS nicht laden darf.
 * Abgerufen wird nur, was die Länderseite braucht: die Warnstufen und der Stand, nicht die Volltexte.
 */
const advisoryProxy = {
  "/api/advisory/aa": {
    target: "https://www.auswaertiges-amt.de",
    changeOrigin: true,
    rewrite: () => "/opendata/travelwarning",
  },
  "/api/advisory/fcdo": {
    target: "https://www.gov.uk",
    changeOrigin: true,
    rewrite: (path: string) => path.replace("/api/advisory/fcdo", "/api/content/foreign-travel-advice"),
  },
};

export default defineConfig({
  plugins: [react(), localData()],
  server: { port: 5173, proxy: advisoryProxy },
  build: { chunkSizeWarningLimit: 2500 },
});
