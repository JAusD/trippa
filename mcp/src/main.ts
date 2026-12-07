#!/usr/bin/env node
/**
 * MCP-Server des Reiseplaners (stdio). Einbinden in Claude Code oder Gemini CLI, siehe README.
 * Konfiguration über Umgebungsvariablen (shared/src/config.ts):
 *   TRIPPA_SERVICE_ACCOUNT  Pfad zur Firebase-Dienstkonto-Datei (dann Firestore)
 *   TRIPPA_DATA_DIR         Ordner für JSON-Dateien (wenn kein Dienstkonto)
 *   TRIPPA_USER             Name für „geändert von“ (Standard: ki-agent)
 *   TRIPPA_STADIA_KEY       API-Schlüssel Stadia Maps (Routing, optional)
 *   TRIPPA_HERE_KEY         API-Schlüssel HERE (Routing, optional)
 *   TRIPPA_GOOGLE_KEY       API-Schlüssel Google Routes API (Pkw-Vergleich, optional)
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { actorFromEnv, storeFromEnv } from "@trippa/shared";
import { TOOLS, type Ctx } from "./tools.js";

const ctx: Ctx = {
  store: storeFromEnv(), actor: actorFromEnv(),
  routeKeys: { stadia: process.env.TRIPPA_STADIA_KEY, here: process.env.TRIPPA_HERE_KEY, google: process.env.TRIPPA_GOOGLE_KEY },
};
const server = new McpServer(
  { name: "trippa", version: "0.1.0" },
  { instructions: "Werkzeuge zum Planen von Wohnmobilreisen: Etappen, Übernachtungsplätze und Sehenswürdigkeiten (Must/Should/Could). Zuerst list_trips und get_trip aufrufen, um IDs, Kategorien und Platztypen zu kennen. " +
    "Offene Engstellen-Recherchen (Aufträge aus der App) mit list_pinch_checks abfragen und mit answer_pinch_check beantworten; wenn die Person nach Engstellen, Umfahrungen oder offenen Recherchen fragt, zuerst list_pinch_checks aufrufen." },
);

for (const t of TOOLS) {
  server.registerTool(
    t.name,
    { title: t.title, description: t.description, inputSchema: t.input, annotations: { readOnlyHint: !!t.readOnly } },
    async (args: any) => {
      try {
        const out = await t.run(ctx, args);
        return { content: [{ type: "text" as const, text: typeof out === "string" ? out : JSON.stringify(out, null, 2) }] };
      } catch (e: any) {
        const msg = e?.issues ? `Ungültige Eingabe: ${JSON.stringify(e.issues)}` : String(e?.message ?? e);
        return { isError: true, content: [{ type: "text" as const, text: msg }] };
      }
    },
  );
}

// Vorlage für Claude Desktop („+“ → trippa → Engstellen recherchieren): erledigt alle offenen Aufträge
server.registerPrompt(
  "engstellen_recherchieren",
  {
    title: "Engstellen recherchieren",
    description: "Erledigt die offenen Engstellen-Recherchen einer Reise (Aufträge aus der App).",
    argsSchema: { tripId: z.string().optional().describe("ID der Reise; leer = alle Reisen") },
  },
  ({ tripId }) => ({
    messages: [{
      role: "user" as const,
      content: {
        type: "text" as const,
        text: `Erledige die offenen Engstellen-Recherchen ${tripId ? `der Reise ${tripId}` : "aller Reisen (zuerst list_trips)"} mit dem trippa-MCP-Server: ` +
          "1. list_pinch_checks mit status=offen aufrufen. 2. Für jeden Auftrag mit der Websuche den Grund suchen, warum die schwere Route den Abschnitt meidet " +
          "(Brücken mit Gewichtsgrenze, Höhen-/Längen-/Breitenbeschränkungen, Lkw-Verbote, Baustellen, Sperrungen; Straßen in roads, Koordinaten mid, OSM-Befund in osm). " +
          "3. Ergebnis mit answer_pinch_check eintragen: kurze deutsche Zusammenfassung, Ursache, ob es unser Fahrzeug betrifft, Gültigkeit und Quellen-Links. " +
          "Zum Schluss eine kurze Übersicht der Ergebnisse geben.",
      },
    }],
  }),
);

await server.connect(new StdioServerTransport());
