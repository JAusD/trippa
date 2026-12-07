#!/usr/bin/env node
/**
 * Recherche-Wächter: beobachtet die Reisen und lässt offene Recherche-Aufträge aus der App
 * (Engstellen und Landesinfo) von Claude Code abarbeiten (`claude -p` mit dem trippa-MCP-Server).
 * Anleitung und Einrichtung als Dienst auf dem Mac: tools/README.md.
 *
 * Aufruf: npm run watcher [-- --once] [-- --dry-run]
 * Umgebung wie beim MCP-Server (TRIPPA_SERVICE_ACCOUNT bzw. TRIPPA_DATA_DIR, Routing-Schlüssel), dazu:
 *   TRIPPA_CLAUDE_BIN      Pfad zu `claude` (Standard: claude aus PATH)
 *   TRIPPA_CLAUDE_MODEL    Modell für die Recherche (Standard: Voreinstellung von Claude Code)
 *   TRIPPA_WORKER_DIR      Arbeitsordner für Claude (Standard: ~/.trippa/waechter)
 *   TRIPPA_WORKER_USER     Name für „recherchiert von“ (Standard: claude-waechter)
 *   TRIPPA_POLL_SECONDS    Abfrageabstand bei lokalen Dateien (Standard: 30)
 */
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { storeFromEnv } from "@trippa/shared";
import { claudeWorker, mcpEnvFrom } from "./claude-worker.js";
import { sourceFor, startWatcher } from "./watcher-core.js";

const args = new Set(process.argv.slice(2));
const env = process.env;
const here = dirname(fileURLToPath(import.meta.url));
const mcpMain = resolve(here, "../../mcp/dist/main.js");
if (!existsSync(mcpMain)) {
  console.error(`MCP-Server nicht gebaut (${mcpMain}). Zuerst npm run build ausführen.`);
  process.exit(1);
}
const cwd = env.TRIPPA_WORKER_DIR ?? join(homedir(), ".trippa", "waechter");
mkdirSync(cwd, { recursive: true });

const store = storeFromEnv();
const worker = claudeWorker({
  bin: env.TRIPPA_CLAUDE_BIN, cwd, mcpMain, mcpEnv: mcpEnvFrom(env),
  model: env.TRIPPA_CLAUDE_MODEL || undefined,
});
const w = startWatcher({
  source: sourceFor(store, Number(env.TRIPPA_POLL_SECONDS ?? 30) * 1000),
  worker, once: args.has("--once"), dryRun: args.has("--dry-run"),
});
console.log(`${new Date().toISOString()} Recherche-Wächter läuft (${env.TRIPPA_SERVICE_ACCOUNT ? "Firestore" : `Dateien in ${resolve(env.TRIPPA_DATA_DIR ?? "data")}`}).`);

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    console.log(`${new Date().toISOString()} Beende …`);
    void w.stop().then(() => process.exit(0));
  });
}
await w.finished;
process.exit(0);
