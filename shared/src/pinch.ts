import { distanceKm } from "./geo.js";
import type { OsmFinding, PinchCheck, Vehicle } from "./schema.js";

/**
 * Engstellen: Abschnitte, die nur die leichte Route nimmt.
 * Hier stehen die lokale Prüfung über OpenStreetMap (Overpass) und Hilfen für die Rechercheaufträge.
 * Eine Prüfung ist genau eine Overpass-Abfrage entlang eines kurzen Abschnitts, ausgelöst durch einen Klick.
 */

export const OVERPASS_URL = "https://overpass-api.de/api/interpreter";
/** Öffentliche Overpass-Server in der Reihenfolge, in der sie gefragt werden (bei Überlastung der nächste). */
export const OVERPASS_URLS = [
  OVERPASS_URL,
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];
/** Wartezeit je Server, bevor der nächste gefragt wird. */
const OVERPASS_TIMEOUT_MS = 25000;
/** Breite, mit der gerechnet wird, wenn das Fahrzeug keine hat (Wohnmobile meist 2,3 m). */
const DEFAULT_WIDTH_M = 2.3;

type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) =>
  Promise<{ ok: boolean; status: number; json(): Promise<any>; text(): Promise<string> }>;

export interface OsmCheck { findings: OsmFinding[]; roads: string[]; checkedAt: string }

/** Anfang, Mitte und Ende eines Abschnitts (mehr wird am Auftrag nicht gespeichert). */
export function sectionPoints(coords: [number, number][]): { from: [number, number]; mid: [number, number]; to: [number, number] } {
  if (!coords.length) throw new Error("Abschnitt ohne Punkte");
  return { from: coords[0]!, mid: coords[Math.floor(coords.length / 2)]!, to: coords.at(-1)! };
}

/** Stabile ID eines Auftrags aus Anbieter, Gewicht und Mitte des Abschnitts. */
export function pinchId(provider: string, lightT: number, mid: [number, number]): string {
  const n = (x: number) => (x < 0 ? "m" : "") + Math.abs(Math.round(x * 1e4));
  return `${provider}-${Math.round(lightT * 10)}-${n(mid[0])}-${n(mid[1])}`;
}

/** Auftrag, der zu einem Abschnitt gehört: gleicher Anbieter und Gewicht, Mitte höchstens 200 m vom Abschnitt entfernt. */
export function matchPinchCheck(checks: PinchCheck[], d: { provider: string; lightT: number; coords: [number, number][] }): PinchCheck | undefined {
  return checks.find((c) => c.provider === d.provider && c.lightT === d.lightT &&
    d.coords.some((p) => distanceKm(p[0], p[1], c.mid[0], c.mid[1]) <= 0.2));
}

export const osmLink = ([lat, lon]: [number, number]) => `https://www.openstreetmap.org/?mlat=${lat.toFixed(5)}&mlon=${lon.toFixed(5)}#map=16/${lat.toFixed(5)}/${lon.toFixed(5)}`;
export const googleMapsLink = ([lat, lon]: [number, number]) => `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(5)},${lon.toFixed(5)}`;

/**
 * Auftrag an Claude (mit dem trippa-MCP-Server), offene Engstellen-Recherchen zu erledigen.
 * Gleicher Wortlaut für die MCP-Vorlage, den Kopier-Knopf der App und den Recherche-Wächter.
 * Mit checkIds nur diese Aufträge.
 */
export function pinchResearchAsk(tripId?: string, checkIds: string[] = []): string {
  const which = tripId ? `der Reise ${tripId}` : "aller Reisen (zuerst list_trips)";
  const only = checkIds.length ? ` Bearbeite nur diese Aufträge (checkId): ${checkIds.join(", ")}.` : "";
  return `Erledige mit dem trippa-MCP-Server die offenen Engstellen-Recherchen ${which}.${only} ` +
    "1. list_pinch_checks mit status=offen aufrufen. 2. Für jeden Auftrag mit der Websuche den Grund suchen, warum die schwere Route den Abschnitt meidet " +
    "(Brücken mit Gewichtsgrenze, Höhen-/Längen-/Breitenbeschränkungen, Lkw-Verbote, Baustellen, Sperrungen; Straßen in roads, Koordinaten mid, OSM-Befund in osm). " +
    "3. Ergebnis mit answer_pinch_check eintragen: kurze deutsche Zusammenfassung, Ursache, ob es unser Fahrzeug betrifft, Gültigkeit und Quellen-Links. " +
    "Lässt sich der Grund nicht klären, trotzdem mit cause unklar antworten und sagen, was geprüft wurde. Zum Schluss eine kurze Übersicht der Ergebnisse geben.";
}

/**
 * Vereinfacht einen Abschnitt für die Abfrage: Douglas-Peucker mit 10 m Toleranz (Kurven bleiben erhalten),
 * danach höchstens n Punkte, gleichmäßig verteilt. Anfang und Ende bleiben.
 */
export function thin(coords: [number, number][], n = 150): [number, number][] {
  if (coords.length <= 2) return coords;
  const k = Math.cos((coords[0]![0] * Math.PI) / 180);
  const xy = coords.map(([la, lo]) => [lo * 111320 * k, la * 110540] as const);
  const keep = new Uint8Array(coords.length);
  keep[0] = keep[coords.length - 1] = 1;
  const stack: [number, number][] = [[0, coords.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = xy[a]!, [bx, by] = xy[b]!;
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1;
    let far = -1, dmax = 10;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs(dy * (xy[i]![0] - ax) - dx * (xy[i]![1] - ay)) / len;
      if (d > dmax) { dmax = d; far = i; }
    }
    if (far > 0) { keep[far] = 1; stack.push([a, far], [far, b]); }
  }
  const simple = coords.filter((_, i) => keep[i]);
  if (simple.length <= n) return simple;
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) out.push(simple[Math.round((i * (simple.length - 1)) / (n - 1))]!);
  return out;
}

const RESTRICTION_KEYS = "^(max(weight|weightrating|axleload|height|length|width)|hgv|goods|motor_vehicle)(:conditional)?$";

/** Overpass-Abfrage: Beschränkungen und Straßennamen in 20 m Abstand entlang des Abschnitts. */
export function overpassQuery(coords: [number, number][], radiusM = 20): string {
  const line = thin(coords).map(([la, lo]) => `${la.toFixed(6)},${lo.toFixed(6)}`).join(",");
  return `[out:json][timeout:25];(` +
    `way(around:${radiusM},${line})[highway][~"${RESTRICTION_KEYS}"~"."];` +
    `node(around:${radiusM},${line})[~"${RESTRICTION_KEYS}"~"."];` +
    `way(around:${radiusM},${line})[highway][~"^(name|ref)$"~"."];` +
    `);out tags;`;
}

/** Gewicht in Tonnen aus OSM-Werten wie „3“, „3.5 t“, „7500 kg“, „10 st“. */
export function parseWeightT(v: string): number | undefined {
  const m = v.trim().replace(",", ".").match(/^([\d.]+)\s*(t|kg|st|lbs?)?$/i);
  if (!m) return undefined;
  const n = Number(m[1]), u = (m[2] ?? "t").toLowerCase();
  if (!Number.isFinite(n)) return undefined;
  return u === "kg" ? n / 1000 : u === "st" ? n * 0.907 : u.startsWith("lb") ? n * 0.000454 : n;
}

/** Maß in Metern aus OSM-Werten wie „3.4“, „3.4 m“, „11'6\"“, „12 ft“. */
export function parseMeters(v: string): number | undefined {
  const s = v.trim().replace(",", ".");
  const ft = s.match(/^(\d+)\s*'\s*(?:(\d+(?:\.\d+)?)\s*")?$/);
  if (ft) return Number(ft[1]) * 0.3048 + Number(ft[2] ?? 0) * 0.0254;
  const m = s.match(/^([\d.]+)\s*(m|ft)?$/i);
  if (!m) return undefined;
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return undefined;
  return m[2]?.toLowerCase() === "ft" ? n * 0.3048 : n;
}

const de = (n: number) => (Math.round(n * 100) / 100).toLocaleString("de-DE");
const BLOCKING = new Set(["no", "destination", "delivery", "private", "agricultural", "forestry"]);

/** Bewertet ein OSM-Merkmal für das Fahrzeug mit dem schweren Gewicht. */
export function assessTag(tag: string, raw: string, v: Vehicle, heavyT: number): { relevant: boolean; reason: string } {
  const base = tag.replace(/:conditional$/, "");
  const cond = tag.endsWith(":conditional");
  const value = cond ? raw.split("@")[0]!.trim() : raw;
  const when = cond ? ` (zeitweise: ${raw.split("@").slice(1).join("@").trim().replace(/^\(|\)$/g, "")})` : "";
  const len = Math.max(v.lengthM, v.lengthWithRackM ?? 0), width = v.widthM ?? DEFAULT_WIDTH_M;
  if (base === "maxweight" || base === "maxweightrating") {
    const t = parseWeightT(value);
    if (t === undefined) return { relevant: false, reason: `Gewichtsgrenze „${raw}“` };
    return t < heavyT
      ? { relevant: true, reason: `Gewichtsgrenze ${de(t)} t, Fahrzeug ${de(heavyT)} t${when}` }
      : { relevant: false, reason: `Gewichtsgrenze ${de(t)} t, unkritisch${when}` };
  }
  if (base === "maxaxleload") return { relevant: false, reason: `Achslast höchstens ${value}${when}` };
  const dim = { maxheight: ["Höhe", v.heightM], maxlength: ["Länge", len], maxwidth: ["Breite", width] } as const;
  if (base in dim) {
    const [label, have] = dim[base as keyof typeof dim];
    const m = parseMeters(value);
    if (m === undefined) return { relevant: false, reason: `${label} „${raw}“` };
    return m < have
      ? { relevant: true, reason: `${label} höchstens ${de(m)} m, Fahrzeug ${de(have)} m${when}` }
      : { relevant: false, reason: `${label} höchstens ${de(m)} m, unkritisch${when}` };
  }
  if (base === "hgv") {
    const blocked = BLOCKING.has(value);
    return {
      relevant: blocked && heavyT > 3.5,
      reason: blocked ? `Lkw über 3,5 t: ${value === "no" ? "verboten" : `nur ${value === "destination" ? "Anlieger" : value}`}${when}` : `Lkw: ${value}${when}`,
    };
  }
  if (base === "motor_vehicle") {
    const blocked = BLOCKING.has(value);
    return { relevant: blocked, reason: blocked ? `Kraftfahrzeuge: ${value === "no" ? "verboten" : `nur ${value}`}${when}` : `Kraftfahrzeuge: ${value}${when}` };
  }
  // goods: gilt für Lieferwagen und Güterverkehr, nicht für Wohnmobile
  return { relevant: false, reason: `Güterverkehr: ${value}${when}` };
}

/**
 * Liest eine Overpass-Antwort. Kein JSON (HTML- oder XML-Fehlerseite) oder ein Laufzeitfehler des Servers
 * (Zeitlimit, Speicher) zählt als Serverstörung; dann wird der nächste Server gefragt.
 */
export function parseOverpass(text: string): { ok: true; json: { elements?: OverpassElement[]; remark?: string } } | { ok: false; reason: string } {
  let json: any;
  try { json = JSON.parse(text); } catch {
    const busy = /too busy|rate_limited|timeout|Dispatcher/i.test(text);
    return { ok: false, reason: busy ? "Server überlastet (Fehlerseite statt Daten)" : "Server lieferte eine Fehlerseite statt Daten" };
  }
  if (!json || typeof json !== "object") return { ok: false, reason: "Server lieferte unbrauchbare Daten" };
  if (typeof json.remark === "string" && /runtime error|timed out|out of memory/i.test(json.remark)) {
    return { ok: false, reason: "Server hat die Abfrage abgebrochen (überlastet)" };
  }
  return { ok: true, json };
}

/**
 * Prüft einen Abschnitt in OpenStreetMap: Gewichts-, Höhen-, Längen- und Breitenbeschränkungen, Lkw-Verbote
 * und die Straßennamen (für den Rechercheauftrag). Gesendet werden nur die Koordinaten des Abschnitts.
 */
/** Einstellungen für eine Overpass-Abfrage (Fetch und Server austauschbar für Tests). */
export interface OverpassOptions { fetch?: Fetch; url?: string; urls?: string[]; timeoutMs?: number; signal?: AbortSignal }
export type OverpassElement = { type: string; id: number; lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> };

/**
 * Schickt eine Overpass-Abfrage an die öffentlichen Server, bei Überlastung an den nächsten.
 * Wirft einen verständlichen Fehler, wenn kein Server Daten liefert.
 */
export async function overpassFetch(query: string, o: OverpassOptions = {}): Promise<{ elements?: OverpassElement[]; remark?: string }> {
  const f: Fetch = o.fetch ?? (globalThis.fetch as unknown as Fetch);
  const urls = o.urls ?? (o.url ? [o.url] : OVERPASS_URLS);
  const body = "data=" + encodeURIComponent(query);
  let last = "", tried = 0;
  for (const url of urls) {
    tried++;
    if (o.signal?.aborted) throw new Error("abgebrochen");
    // eigener Abbruch je Server: Zeitlimit oder Abbruch von außen
    const ctl = new AbortController();
    const onAbort = () => ctl.abort();
    o.signal?.addEventListener("abort", onAbort);
    const timer = setTimeout(() => ctl.abort(), o.timeoutMs ?? OVERPASS_TIMEOUT_MS);
    try {
      const r = await f(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body, signal: ctl.signal });
      if (r.ok) {
        // erst als Text lesen: überlastete Server antworten teils mit 200 und einer HTML- oder XML-Fehlerseite
        const text = await r.text();
        const parsed = parseOverpass(text);
        if (parsed.ok) return parsed.json;
        last = parsed.reason;
        continue;
      }
      last = r.status === 429 ? "zu viele Anfragen" : r.status >= 500 ? `Server überlastet (Fehler ${r.status})` : `Fehler ${r.status}`;
      if (r.status < 500 && r.status !== 429) break; // Fehler in der Abfrage selbst: andere Server helfen nicht
    } catch (e) {
      if (o.signal?.aborted) throw e;
      last = ctl.signal.aborted ? "keine Antwort (Zeitlimit)" : "keine Verbindung";
    } finally {
      clearTimeout(timer);
      o.signal?.removeEventListener("abort", onAbort);
    }
  }
  throw new Error(`OpenStreetMap-Abfrage gerade nicht möglich: ${last}${tried > 1 ? ` bei allen ${tried} Servern` : ""}. Das liegt an den öffentlichen OSM-Servern, nicht an trippa. Bitte in ein bis zwei Minuten erneut versuchen.`);
}

export async function checkOsm(o: { coords: [number, number][]; vehicle: Vehicle; heavyT: number; fetch?: Fetch; url?: string; urls?: string[]; timeoutMs?: number; now?: () => Date; signal?: AbortSignal }): Promise<OsmCheck> {
  let j: { elements?: OverpassElement[] };
  try { j = await overpassFetch(overpassQuery(o.coords), o); } catch (e) {
    throw e instanceof Error && e.message.startsWith("OpenStreetMap-Abfrage") ? new Error(e.message.replace("OpenStreetMap-Abfrage", "OpenStreetMap-Prüfung")) : e;
  }
  const re = new RegExp(RESTRICTION_KEYS);
  const findings: OsmFinding[] = [];
  const roads: string[] = [];
  for (const el of j.elements ?? []) {
    const t = el.tags ?? {};
    const label = [t.ref, t.name].filter(Boolean).join(" ");
    if (el.type === "way" && t.highway && label && !roads.includes(label)) roads.push(label);
    const bridge = t.bridge && t.bridge !== "no" ? "Brücke" : "";
    const name = [label || (t.barrier ? `Hindernis (${t.barrier})` : ""), bridge].filter(Boolean).join(", ") || undefined;
    for (const [tag, value] of Object.entries(t)) {
      if (!re.test(tag)) continue;
      const osm = `${el.type}/${el.id}`;
      if (findings.some((x) => x.osm === osm && x.tag === tag)) continue;
      findings.push({ osm, ...(name ? { name } : {}), tag, value, ...assessTag(tag, value, o.vehicle, o.heavyT) });
    }
  }
  // Wichtige zuerst
  findings.sort((a, b) => Number(b.relevant) - Number(a.relevant));
  return { findings, roads: roads.slice(0, 12), checkedAt: (o.now?.() ?? new Date()).toISOString() };
}
