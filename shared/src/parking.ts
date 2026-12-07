import { distanceKm } from "./geo.js";
import { overpassFetch, parseMeters, type OverpassElement, type OverpassOptions } from "./pinch.js";
import type { Vehicle } from "./schema.js";

/**
 * Parkplätze bei Sehenswürdigkeiten: eine Overpass-Abfrage (OpenStreetMap, amenity=parking) im Umkreis
 * eines Ziels, ausgelöst beim Öffnen der Ortskarte. Nichts davon wird gespeichert.
 * Bewertet wird, ob der Platz zum Fahrzeug passt (Höhe, Länge, Wohnmobil-Freigabe, Parkhaus).
 */

/** Umkreis der ersten Abfrage. Die Koordinaten der Ziele sind teils grob (zwei bis drei Nachkommastellen). */
export const PARKING_RADIUS_M = 1500;
/** Umkreis auf Wunsch („weiter suchen“). */
export const PARKING_RADIUS_WIDE_M = 4000;

/** wohnmobil = ausdrücklich für Wohnmobile; moeglich = keine Beschränkung bekannt; nein = passt nicht. */
export type ParkingFit = "wohnmobil" | "moeglich" | "nein";

export interface ParkingSpot {
  /** OSM-Objekt, z. B. „way/123“. */
  osm: string;
  lat: number;
  lon: number;
  name?: string;
  /** Entfernung zum Ziel in Metern (Luftlinie). */
  distanceM: number;
  fit: ParkingFit;
  /** Gründe für die Bewertung und weitere Merkmale, kurz und auf Deutsch. */
  notes: string[];
  /** Gebühr: true = kostenpflichtig, false = kostenlos, undefined = unbekannt. */
  fee?: boolean;
  capacity?: number;
}

const de = (n: number) => (Math.round(n * 100) / 100).toLocaleString("de-DE");
const YES = new Set(["yes", "designated", "permissive"]);
const CLOSED = new Set(["private", "no"]);
const PARKHAUS: Record<string, string> = { underground: "Tiefgarage", "multi-storey": "Parkhaus", rooftop: "Parkdeck" };

/** Overpass-Abfrage: alle öffentlichen Parkplätze im Umkreis (Punkte, Flächen, Relationen mit Mittelpunkt). */
export function parkingQuery(lat: number, lon: number, radiusM = PARKING_RADIUS_M): string {
  return `[out:json][timeout:25];nwr(around:${Math.round(radiusM)},${lat.toFixed(6)},${lon.toFixed(6)})[amenity=parking];out center tags 80;`;
}

/** Bewertet einen Parkplatz für das Fahrzeug. Gibt undefined zurück, wenn er nicht öffentlich ist. */
export function assessParking(t: Record<string, string>, v: Vehicle): { fit: ParkingFit; notes: string[] } | undefined {
  if (CLOSED.has(t.access ?? "")) return undefined;
  const notes: string[] = [];
  const no: string[] = [];
  const len = Math.max(v.lengthM, v.lengthWithRackM ?? 0);
  const mh = t.motorhome ?? t.caravan;
  const capMh = Number(t["capacity:motorhome"] ?? t["capacity:caravan"] ?? t["capacity:caravans"] ?? NaN);
  const camper = (mh !== undefined && YES.has(mh)) || capMh > 0;

  if (mh === "no") no.push("Wohnmobile nicht erlaubt");
  const h = t.maxheight !== undefined ? parseMeters(t.maxheight) : undefined;
  if (h !== undefined) (h < v.heightM ? no : notes).push(`Höhe höchstens ${de(h)} m${h < v.heightM ? `, Fahrzeug ${de(v.heightM)} m` : ""}`);
  else if (t.maxheight === "default" || t.maxheight === "below_default") no.push("Höhenbegrenzung");
  const l = t.maxlength !== undefined ? parseMeters(t.maxlength) : undefined;
  if (l !== undefined) (l < len ? no : notes).push(`Länge höchstens ${de(l)} m${l < len ? `, Fahrzeug ${de(len)} m` : ""}`);
  const kind = PARKHAUS[t.parking ?? ""];
  // Parkhäuser und Tiefgaragen sind ohne angegebene Höhe für Wohnmobile praktisch immer zu niedrig
  if (kind && h === undefined && !camper) no.push(`${kind}, Einfahrt meist zu niedrig`);
  else if (kind) notes.push(kind);
  if (t.parking === "street_side" || t.parking === "lane") notes.push("am Straßenrand");

  if (camper) notes.unshift(capMh > 0 ? `${capMh} Wohnmobil-Plätze` : "Wohnmobile ausdrücklich erlaubt");
  if (t.access === "customers") notes.push("nur für Kunden/Besucher");
  if (t.maxstay) notes.push(`Parkdauer höchstens ${durationDe(t.maxstay)}`);
  const overnight = t["overnight"] ?? t["camping"];
  if (overnight === "no") notes.push("Übernachten nicht erlaubt");
  if (t.surface && /gravel|grass|dirt|ground|unpaved|compacted|fine_gravel/.test(t.surface)) notes.push("unbefestigt");

  if (no.length) return { fit: "nein", notes: [...no, ...notes] };
  return { fit: camper ? "wohnmobil" : "moeglich", notes };
}

/** Gebühr aus fee/charge. */
function feeOf(t: Record<string, string>): boolean | undefined {
  if (t.fee === "no") return false;
  if (t.fee === "yes" || t.charge || t["fee:conditional"]) return true;
  return undefined;
}

/** OSM-Dauer wie „3 hours“ oder „30 minutes“ auf Deutsch. */
export function durationDe(v: string): string {
  return v.replace(/(\d+(?:[.,]\d+)?)\s*(hours?|hrs?|h)\b/gi, "$1 Std.").replace(/(\d+)\s*(minutes?|mins?)\b/gi, "$1 Min.")
    .replace(/(\d+)\s*days?\b/gi, (_, n) => `${n} ${n === "1" ? "Tag" : "Tage"}`);
}

const RANK: Record<ParkingFit, number> = { wohnmobil: 0, moeglich: 1, nein: 2 };
/** Bis zu so vielen Stellplätzen gilt ein Parkplatz als sehr klein. */
const SMALL = 4;
const rank = (s: ParkingSpot) => RANK[s.fit] + (s.fit === "moeglich" && (s.capacity ?? 99) <= SMALL ? 0.5 : 0);

/** Liest die Overpass-Antwort: bewertet, nach Eignung und Entfernung sortiert. */
export function parseParking(elements: OverpassElement[], at: { lat: number; lon: number }, v: Vehicle): ParkingSpot[] {
  const out: ParkingSpot[] = [];
  for (const el of elements) {
    const lat = el.lat ?? el.center?.lat, lon = el.lon ?? el.center?.lon;
    if (lat === undefined || lon === undefined) continue;
    const t = el.tags ?? {};
    const a = assessParking(t, v);
    if (!a) continue;
    const fee = feeOf(t);
    const cap = Number(t.capacity);
    const notes = [...a.notes];
    if (t.charge) notes.push(`Gebühr: ${durationDe(t.charge)}`);
    // sehr kleine Plätze (Parkbuchten) reichen selten für ein Wohnmobil
    if (a.fit === "moeglich" && Number.isFinite(cap) && cap > 0 && cap <= SMALL) notes.push("sehr klein");
    out.push({
      osm: `${el.type}/${el.id}`, lat, lon,
      ...(t.name ? { name: t.name } : {}),
      distanceM: Math.round(distanceKm(at.lat, at.lon, lat, lon) * 1000),
      fit: a.fit, notes,
      ...(fee !== undefined ? { fee } : {}),
      ...(Number.isFinite(cap) && cap > 0 ? { capacity: cap } : {}),
    });
  }
  out.sort((a, b) => rank(a) - rank(b) || a.distanceM - b.distanceM);
  // Ein Parkplatz ist in OSM oft in mehrere Flächen geteilt: gleiche Merkmale und nah beieinander → ein Eintrag
  const merged: ParkingSpot[] = [];
  for (const s of out) {
    const same = merged.find((m) => m.fit === s.fit && m.name === s.name && m.fee === s.fee && m.notes.join("|") === s.notes.join("|") &&
      distanceKm(m.lat, m.lon, s.lat, s.lon) * 1000 <= MERGE_M);
    if (!same) { merged.push(s); continue; }
    if (s.capacity) same.capacity = (same.capacity ?? 0) + s.capacity;
  }
  return merged;
}

/** Teilflächen eines Parkplatzes, die höchstens so weit auseinander liegen, werden zusammengefasst. */
const MERGE_M = 80;

/** Sucht Parkplätze um ein Ziel. Gesendet werden nur die Koordinaten des Ziels und der Umkreis. */
export async function findParking(o: { lat: number; lon: number; vehicle: Vehicle; radiusM?: number } & OverpassOptions): Promise<ParkingSpot[]> {
  const j = await overpassFetch(parkingQuery(o.lat, o.lon, o.radiusM), o);
  return parseParking(j.elements ?? [], o, o.vehicle);
}

/** Entfernung kurz: „350 m“, „1,2 km“. */
export function fmtDistance(m: number): string {
  return m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(Math.round(m / 100) / 10).toLocaleString("de-DE")} km`;
}

export const PARKING_FIT_LABEL: Record<ParkingFit, string> = {
  wohnmobil: "Wohnmobil-Parkplatz",
  moeglich: "Parkplatz, keine Beschränkung eingetragen",
  nein: "passt nicht",
};
