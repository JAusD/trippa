import { spawn } from "node:child_process";
import { resolve } from "node:path";
import type { JobBatch, ResearchWorker, WorkerResult } from "@trippa/shared";

/**
 * Abarbeiter über Claude Code im Druckmodus (`claude -p`) auf dem eigenen Rechner.
 * Nutzt die Anmeldung von Claude Code (Abo); kein API-Schlüssel nötig. Claude bekommt nur den trippa-MCP-Server
 * sowie Websuche und Webabruf, keine Shell und keinen Dateizugriff.
 */
export interface ClaudeWorkerOptions {
  /** Pfad zur Claude-Code-Kommandozeile, Standard `claude` */
  bin?: string;
  /** Arbeitsordner (leer, damit keine Projekt-Einstellungen geladen werden) */
  cwd: string;
  /** Pfad zu mcp/dist/main.js */
  mcpMain: string;
  /** Node für den MCP-Server, Standard der laufende Prozess */
  node?: string;
  /** Umgebung für den MCP-Server (Speicher, Schlüssel, TRIPPA_USER) */
  mcpEnv: Record<string, string>;
  model?: string;
  maxTurns?: number;
  timeoutMs?: number;
  /** Für Tests: Ersatz für child_process.spawn */
  spawn?: typeof spawn;
}

/** Umgebungsvariablen, die der MCP-Server aus der Umgebung des Wächters übernimmt. */
const PASS = ["TRIPPA_STORE", "TRIPPA_SERVICE_ACCOUNT", "TRIPPA_PROJECT_ID", "TRIPPA_DATA_DIR", "TRIPPA_STADIA_KEY", "TRIPPA_HERE_KEY", "TRIPPA_GOOGLE_KEY"];

export function mcpEnvFrom(env: NodeJS.ProcessEnv, user = "claude-waechter"): Record<string, string> {
  const out: Record<string, string> = { TRIPPA_USER: env.TRIPPA_WORKER_USER ?? user };
  for (const k of PASS) {
    const v = env[k];
    if (!v) continue;
    // Pfade absolut machen: Claude startet den MCP-Server im Arbeitsordner des Wächters
    out[k] = k === "TRIPPA_SERVICE_ACCOUNT" || k === "TRIPPA_DATA_DIR" ? resolve(v) : v;
  }
  if (!out.TRIPPA_SERVICE_ACCOUNT && !out.TRIPPA_DATA_DIR) out.TRIPPA_DATA_DIR = resolve("data");
  return out;
}

export function mcpConfig(o: Pick<ClaudeWorkerOptions, "mcpMain" | "node" | "mcpEnv">): string {
  return JSON.stringify({ mcpServers: { trippa: { type: "stdio", command: o.node ?? process.execPath, args: [o.mcpMain], env: o.mcpEnv } } });
}

export function claudeArgs(batch: JobBatch, o: Pick<ClaudeWorkerOptions, "mcpMain" | "node" | "mcpEnv" | "model" | "maxTurns">): string[] {
  const allowed = [...batch.tools.map((t) => `mcp__trippa__${t}`), "WebSearch", "WebFetch"];
  return [
    "-p", batch.prompt,
    "--mcp-config", mcpConfig(o), "--strict-mcp-config",
    // eingebaute Werkzeuge auf Websuche und Webabruf beschränken
    "--tools", "WebSearch,WebFetch",
    "--allowedTools", allowed.join(","),
    // alles andere ablehnen statt nachzufragen: es sitzt niemand davor
    "--permission-mode", "dontAsk", "--permission-prompts", "none",
    "--output-format", "json",
    "--max-turns", String(o.maxTurns ?? 80),
    ...(o.model ? ["--model", o.model] : []),
  ];
}

/** Liest die JSON-Ausgabe von `claude -p --output-format json`. */
export function parseClaudeOutput(stdout: string, stderr: string, code: number | null): WorkerResult {
  let j: any;
  try { j = JSON.parse(stdout.trim().split("\n").pop() ?? ""); } catch { /* keine JSON-Ausgabe */ }
  if (!j) {
    const msg = (stderr || stdout).trim().slice(0, 500) || `ohne Ausgabe beendet (Code ${code})`;
    return { ok: false, summary: msg };
  }
  const ok = code === 0 && !j.is_error && j.subtype !== "error_max_turns";
  return {
    ok,
    summary: String(j.result ?? j.subtype ?? "").trim() || (ok ? "fertig" : `Fehler (${j.subtype ?? code})`),
    costUsd: typeof j.total_cost_usd === "number" ? j.total_cost_usd : undefined,
    turns: typeof j.num_turns === "number" ? j.num_turns : undefined,
  };
}

export function claudeWorker(o: ClaudeWorkerOptions): ResearchWorker {
  const run = o.spawn ?? spawn;
  return {
    name: "claude -p",
    run(batch, signal) {
      return new Promise((done) => {
        const child = run(o.bin ?? "claude", claudeArgs(batch, o), { cwd: o.cwd, stdio: ["ignore", "pipe", "pipe"], env: process.env });
        let out = "", err = "";
        child.stdout?.on("data", (d) => { out += d; });
        child.stderr?.on("data", (d) => { err += d; });
        // SIGINT beendet den laufenden Schritt sauber, SIGTERM danach hart
        const stop = () => {
          child.kill("SIGINT");
          setTimeout(() => { if (child.exitCode === null) child.kill("SIGTERM"); }, 10_000).unref();
        };
        const timer = setTimeout(() => { err = `Zeitlimit (${Math.round((o.timeoutMs ?? 0) / 60_000)} min) überschritten. ` + err; stop(); }, o.timeoutMs ?? 20 * 60_000);
        signal?.addEventListener("abort", stop, { once: true });
        child.on("error", (e: NodeJS.ErrnoException) => {
          clearTimeout(timer);
          done({ ok: false, summary: e.code === "ENOENT" ? `Claude Code nicht gefunden (${o.bin ?? "claude"}). TRIPPA_CLAUDE_BIN setzen.` : String(e.message) });
        });
        child.on("close", (code) => {
          clearTimeout(timer);
          signal?.removeEventListener("abort", stop);
          done(parseClaudeOutput(out, err, code));
        });
      });
    },
  };
}
