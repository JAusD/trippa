import { mkdir, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { INBOX_TOKEN_HEADER, SiteCapture } from "./site-capture.js";

/**
 * Lokaler Eingangskorb für Plätze aus Stellplatz-Portalen (nur Node, läuft im Entwicklungsserver der App).
 *
 * Lesezeichen, Tampermonkey-Script oder Browser-Erweiterung schicken einen ausgelesenen Platz
 * (`SiteCapture`) an `POST /api/inbox`. Der Korb legt ihn nur ab; die offene App holt ihn mit
 * `GET /api/inbox`, zeigt das Formular und speichert über ihren normalen Weg (Firestore oder lokal).
 * Der Server kennt deshalb keine Zugangsdaten und schreibt nie selbst in eine Reise.
 *
 * Schutz: nur Anfragen an localhost/127.0.0.1 (gegen DNS-Rebinding), Schreiben nur mit Token in der
 * Kopfzeile `X-Trippa-Token`. Das Token lesen die App selbst (gleiche Herkunft), Scripts mit eigener
 * Berechtigung für localhost (Tampermonkey `@connect localhost`, Erweiterung mit host_permissions) und die
 * Portale aus `INBOX_ORIGINS`. Andere Seiten bekommen keine CORS-Freigabe, können also weder das Token
 * lesen noch etwas ablegen. Die Liste lesen und Einträge löschen darf nur die App.
 */

export const InboxEntry = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  receivedAt: z.string(),
  capture: SiteCapture,
});
export type InboxEntry = z.infer<typeof InboxEntry>;

/** Herkünfte, aus denen ein Lesezeichen direkt in den Korb schreiben darf (CORS). */
export const INBOX_ORIGINS = /^https:\/\/([a-z0-9-]+\.)*(searchforsites\.co\.uk|campercontact\.com|park4night\.com|pincamp\.(de|com|at|ch|nl|it|fr|es))$/;

const MAX_ENTRIES = 200;
const MAX_BODY = 64 * 1024;

export class CaptureInbox {
  constructor(private readonly dir: string) {}

  private file(id: string) {
    return join(this.dir, `${id}.json`);
  }

  /** Token des Korbs; wird beim ersten Aufruf zufällig erzeugt und im Ordner gespeichert. */
  async token(): Promise<string> {
    const f = join(this.dir, "token");
    try {
      const t = (await readFile(f, "utf8")).trim();
      if (t.length >= 20) return t;
    } catch { /* noch keins */ }
    await mkdir(this.dir, { recursive: true });
    const t = randomBytes(24).toString("base64url");
    await writeFile(f, t + "\n", { encoding: "utf8", mode: 0o600 });
    return t;
  }

  async list(): Promise<InboxEntry[]> {
    let names: string[] = [];
    try { names = (await readdir(this.dir)).filter((n) => n.endsWith(".json")); } catch { return []; }
    const out: InboxEntry[] = [];
    for (const n of names) {
      try { out.push(InboxEntry.parse(JSON.parse(await readFile(join(this.dir, n), "utf8")))); } catch { /* kaputte Datei überspringen */ }
    }
    return out.sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
  }

  async add(capture: unknown): Promise<InboxEntry> {
    const c = SiteCapture.parse(capture);
    const all = await this.list();
    if (all.length >= MAX_ENTRIES) throw new Error(`Der Eingangskorb ist voll (${MAX_ENTRIES} Plätze). Bitte erst in Trippa abarbeiten.`);
    // derselbe Platz noch einmal: alten Eintrag ersetzen statt doppelt ablegen
    for (const e of all) if (e.capture.url === c.url) await this.remove(e.id);
    const entry: InboxEntry = { id: randomUUID(), receivedAt: new Date().toISOString(), capture: c };
    await mkdir(this.dir, { recursive: true });
    const tmp = this.file(entry.id) + ".tmp";
    await writeFile(tmp, JSON.stringify(entry, null, 2) + "\n", "utf8");
    await rename(tmp, this.file(entry.id));
    return entry;
  }

  async remove(id: string): Promise<boolean> {
    if (!/^[a-z0-9-]+$/.test(id)) return false;
    try { await unlink(this.file(id)); return true; } catch { return false; }
  }
}

function sameToken(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function localHost(req: IncomingMessage) {
  const h = String(req.headers.host ?? "").replace(/:\d+$/, "").toLowerCase();
  return h === "localhost" || h === "127.0.0.1" || h === "[::1]";
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((ok, fail) => {
    let s = "";
    req.on("data", (c) => {
      s += c;
      if (s.length > MAX_BODY) { fail(new Error("zu groß")); req.destroy(); }
    });
    req.on("end", () => ok(s));
    req.on("error", fail);
  });
}

/**
 * HTTP-Behandlung unter `/api/inbox` (für Connect/Vite-Middleware; `req.url` ist der Rest hinter /api/inbox).
 * - GET /api/inbox            Liste (nur gleiche Herkunft, ohne CORS)
 * - GET /api/inbox/token      Token (nur gleiche Herkunft bzw. Scripts mit localhost-Berechtigung)
 * - POST /api/inbox           Platz ablegen, Kopfzeile X-Trippa-Token nötig
 * - DELETE /api/inbox/<id>    Eintrag entfernen (nach Speichern oder Verwerfen)
 */
export function inboxHandler(inbox: CaptureInbox) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    const send = (code: number, body: unknown) => {
      res.statusCode = code;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.end(JSON.stringify(body));
    };
    if (!localHost(req)) return send(403, { error: "Nur über localhost erreichbar." });
    const origin = String(req.headers.origin ?? "");
    const portal = INBOX_ORIGINS.test(origin);
    if (portal) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
    }
    const path = (req.url ?? "/").split("?")[0]!.replace(/^\/+|\/+$/g, "");
    if (req.method === "OPTIONS") {
      if (!portal) return send(403, { error: "Herkunft nicht erlaubt." });
      res.setHeader("Access-Control-Allow-Methods", "POST");
      res.setHeader("Access-Control-Allow-Headers", `Content-Type, ${INBOX_TOKEN_HEADER}`);
      // Chrome: Zugriff einer öffentlichen Seite auf localhost (Private Network Access)
      if (req.headers["access-control-request-private-network"]) res.setHeader("Access-Control-Allow-Private-Network", "true");
      res.statusCode = 204;
      res.end();
      return;
    }
    try {
      if (req.method === "POST" && !path) {
        const t = String(req.headers[INBOX_TOKEN_HEADER.toLowerCase()] ?? "");
        if (!t || !sameToken(t, await inbox.token())) return send(401, { error: "Token fehlt oder stimmt nicht." });
        let body: unknown;
        try { body = JSON.parse(await readBody(req)); } catch { return send(400, { error: "Kein gültiges JSON." }); }
        const e = await inbox.add(body);
        return send(200, { ok: true, id: e.id, name: e.capture.name });
      }
      // Lesen und Löschen nur aus der App selbst (kein Portal, keine fremde Herkunft)
      const app = !origin || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
      // Token auch für die eigene Browser-Erweiterung (hat ohnehin Berechtigung für localhost)
      const extension = /^(chrome|moz|safari-web)-extension:\/\//.test(origin);
      // Tampermonkey schickt je nach Version die Herkunft der Portalseite mit
      if (req.method === "GET" && path === "token" && (app || extension || portal)) return send(200, { token: await inbox.token() });
      if (!app) return send(403, { error: "Herkunft nicht erlaubt." });
      if (req.method === "GET" && !path) return send(200, await inbox.list());
      if (req.method === "DELETE" && path) return send((await inbox.remove(path)) ? 200 : 404, {});
      return send(405, { error: "Nicht unterstützt." });
    } catch (e) {
      return send(422, { error: e instanceof Error ? e.message : String(e) });
    }
  };
}
