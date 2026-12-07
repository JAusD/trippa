import { distanceKm } from "./geo.js";
import { OVERPASS_URLS, osmLink, overpassFetch, parseMeters, type OverpassElement, type OverpassOptions } from "./pinch.js";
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

/** Quelle der Parkplätze: OpenStreetMap (Overpass, kostenlos) oder Google Places (kostet je Abfrage). */
export type ParkingProvider = "osm" | "google";

export interface ParkingSpot {
  /** Eindeutige ID: OSM-Objekt wie „way/123“ oder „google/<Place-ID>“. */
  id: string;
  source: ParkingProvider;
  /** Link zum Eintrag (OpenStreetMap bzw. Google Maps). */
  link: string;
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
  /** Öffnungszeiten je Wochentag (nur Google, auf Deutsch). */
  hours?: string[];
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
      id: `${el.type}/${el.id}`, source: "osm", link: osmLink([lat, lon]), lat, lon,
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

// ---------- Google Places (zweite Quelle, wenn OpenStreetMap nicht antwortet) ----------

/**
 * Preis einer Google-Abfrage: Places API (New) „Nearby Search Enterprise + Atmosphere“ (wegen parkingOptions für
 * die Gebühr), 40 US-$ je 1000 Abfragen, die ersten 1000 im Monat frei. Geprüft am 07.12.2026 auf
 * https://developers.google.com/maps/billing-and-pricing/pricing – bei Änderungen hier anpassen.
 */
export const GOOGLE_PARKING_PRICE = { usd: 0.04, freePerMonth: 1000, sku: "Nearby Search Enterprise + Atmosphere", checked: "2026-12-07" };

/** Felder der Google-Abfrage (bestimmen den Preis, siehe GOOGLE_PARKING_PRICE). */
export const GOOGLE_PARKING_FIELDS = [
  "places.id", "places.displayName", "places.location", "places.types", "places.primaryType", "places.googleMapsUri",
  "places.businessStatus", "places.regularOpeningHours", "places.parkingOptions",
].join(",");

/** Google-Ortstypen für Parkplätze (Places API, Tabelle A). */
export const GOOGLE_PARKING_TYPES = ["parking", "parking_lot", "parking_garage"];

/** Anfrage an Nearby Search (New): höchstens 20 Treffer, nach Entfernung. */
export function googleParkingRequest(lat: number, lon: number, radiusM = PARKING_RADIUS_M) {
  return {
    includedTypes: GOOGLE_PARKING_TYPES, maxResultCount: 20, rankPreference: "DISTANCE", languageCode: "de",
    locationRestriction: { circle: { center: { latitude: Number(lat.toFixed(6)), longitude: Number(lon.toFixed(6)) }, radius: Math.min(50000, Math.round(radiusM)) } },
  };
}

export interface GooglePlace {
  id: string;
  displayName?: { text?: string };
  location?: { latitude: number; longitude: number };
  types?: string[];
  primaryType?: string;
  googleMapsUri?: string;
  businessStatus?: string;
  regularOpeningHours?: { weekdayDescriptions?: string[]; periods?: { open?: { day?: number; hour?: number; minute?: number }; close?: unknown }[] };
  parkingOptions?: Partial<Record<"freeParkingLot" | "paidParkingLot" | "freeStreetParking" | "paidStreetParking" | "valetParking" | "freeGarageParking" | "paidGarageParking", boolean>>;
}

const CAMPER_NAME = /wohnmobil|reisemobil|camper|motorhome|motor home|\brv\b|aire|stellplatz|coach/i;
const GARAGE_NAME = /parkhaus|tiefgarage|multi[- ]?stor(e?y|ey)|underground|parkdeck/i;

/** Rund um die Uhr: ein Zeitraum ab Sonntag 0 Uhr ohne Ende (so meldet Google 24/7). */
const always = (h: GooglePlace["regularOpeningHours"]) =>
  !!h?.periods?.length && h.periods.length === 1 && !h.periods[0]!.close && (h.periods[0]!.open?.hour ?? 0) === 0;

/**
 * Bewertet einen Google-Ort. Google kennt keine Höhen- oder Längenbegrenzung und keine Wohnmobil-Freigabe;
 * Parkhäuser gelten deshalb als ungeeignet, sonst „keine Beschränkung bekannt“ mit ehrlichem Hinweis.
 */
export function assessGoogleParking(p: GooglePlace, v: Vehicle): { fit: ParkingFit; notes: string[] } | undefined {
  if (p.businessStatus === "CLOSED_PERMANENTLY") return undefined;
  const name = p.displayName?.text ?? "";
  const types = new Set([...(p.types ?? []), ...(p.primaryType ? [p.primaryType] : [])]);
  const notes: string[] = [];
  if (p.businessStatus === "CLOSED_TEMPORARILY") notes.push("vorübergehend geschlossen");
  const garage = p.primaryType === "parking_garage" || (!types.has("parking_lot") && types.has("parking_garage")) || GARAGE_NAME.test(name);
  if (garage) return { fit: "nein", notes: [`Parkhaus, Einfahrt meist zu niedrig (Höhe bei Google nicht angegeben, Fahrzeug ${de(v.heightM)} m)`, ...notes] };
  if (CAMPER_NAME.test(name)) return { fit: "wohnmobil", notes: ["laut Name für Wohnmobile", "Höhe und Länge bei Google nicht bekannt", ...notes] };
  return { fit: "moeglich", notes: ["Höhe und Länge bei Google nicht bekannt", ...notes] };
}

/** Gebühr aus parkingOptions; nur eindeutige Angaben zählen. */
function googleFee(o: GooglePlace["parkingOptions"]): boolean | undefined {
  if (!o) return undefined;
  const paid = o.paidParkingLot || o.paidGarageParking || o.paidStreetParking;
  const free = o.freeParkingLot || o.freeGarageParking || o.freeStreetParking;
  return paid && !free ? true : free && !paid ? false : undefined;
}

/** Liest die Google-Antwort im selben Format wie die OSM-Treffer. */
export function parseGoogleParking(places: GooglePlace[], at: { lat: number; lon: number }, v: Vehicle): ParkingSpot[] {
  const out: ParkingSpot[] = [];
  for (const p of places) {
    if (!p.id || !p.location) continue;
    const a = assessGoogleParking(p, v);
    if (!a) continue;
    const lat = p.location.latitude, lon = p.location.longitude;
    const fee = googleFee(p.parkingOptions);
    const h = p.regularOpeningHours;
    const notes = [...a.notes];
    if (always(h)) notes.push("rund um die Uhr geöffnet");
    else if (h?.weekdayDescriptions?.length) notes.push("Öffnungszeiten beachten");
    out.push({
      id: `google/${p.id}`, source: "google",
      link: p.googleMapsUri ?? `https://www.google.com/maps/search/?api=1&query=${lat},${lon}&query_place_id=${p.id}`,
      lat, lon, ...(p.displayName?.text ? { name: p.displayName.text } : {}),
      distanceM: Math.round(distanceKm(at.lat, at.lon, lat, lon) * 1000),
      fit: a.fit, notes,
      ...(fee !== undefined ? { fee } : {}),
      ...(!always(h) && h?.weekdayDescriptions?.length ? { hours: h.weekdayDescriptions } : {}),
    });
  }
  return out.sort((a, b) => rank(a) - rank(b) || a.distanceM - b.distanceM);
}

/** Sucht Parkplätze über Google Places. Gesendet werden nur Koordinaten, Umkreis und die Ortstypen. */
export async function findParkingGoogle(o: { lat: number; lon: number; vehicle: Vehicle; radiusM?: number; key?: string; fetch?: OverpassOptions["fetch"]; signal?: AbortSignal }): Promise<ParkingSpot[]> {
  if (!o.key) throw new Error("Google: kein API-Schlüssel hinterlegt (App: VITE_GOOGLE_MAPS_KEY mit freigeschalteter Places API (New)).");
  const f = o.fetch ?? (globalThis.fetch as unknown as NonNullable<OverpassOptions["fetch"]>);
  const r = await f("https://places.googleapis.com/v1/places:searchNearby", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Goog-Api-Key": o.key, "X-Goog-FieldMask": GOOGLE_PARKING_FIELDS },
    body: JSON.stringify(googleParkingRequest(o.lat, o.lon, o.radiusM)),
    ...(o.signal ? { signal: o.signal } : {}),
  });
  if (!r.ok) {
    const t = await r.text().catch(() => "");
    let msg = t;
    try { msg = JSON.parse(t)?.error?.message ?? t; } catch { /* Text */ }
    if (r.status === 403) throw new Error(`Google Places: Zugriff verweigert. Ist die „Places API (New)“ für den Schlüssel freigeschaltet? (${msg.slice(0, 160)})`);
    throw new Error(`Google Places: Fehler ${r.status} ${msg.slice(0, 160)}`);
  }
  const j = await r.json();
  return parseGoogleParking(j.places ?? [], o, o.vehicle);
}

export const PARKING_SOURCE_LABEL: Record<"auto" | "osm" | "google", string> = {
  auto: "OpenStreetMap, bei Ausfall Google",
  osm: "nur OpenStreetMap",
  google: "nur Google",
};

/** Wartezeit je Overpass-Server, wenn danach Google einspringen kann. */
const AUTO_TIMEOUT_MS = 8000;

export interface ParkingResult {
  spots: ParkingSpot[];
  source: ParkingProvider;
  /** Warum Google statt OpenStreetMap gefragt wurde. */
  fallback?: string;
}

/**
 * Parkplatzsuche mit gewählter Quelle. „auto“ fragt OpenStreetMap (zwei Server, je 8 s) und bei Ausfall Google,
 * sofern ein Schlüssel da ist; ohne Schlüssel verhält es sich wie „osm“.
 */
export async function searchParking(o: {
  lat: number; lon: number; vehicle: Vehicle; radiusM?: number; source: "auto" | "osm" | "google"; googleKey?: string;
} & OverpassOptions): Promise<ParkingResult> {
  if (o.source === "google") return { spots: await findParkingGoogle({ ...o, key: o.googleKey }), source: "google" };
  if (o.source === "osm" || !o.googleKey) return { spots: await findParking(o), source: "osm" };
  try {
    return { spots: await findParking({ ...o, urls: o.urls ?? OVERPASS_URLS.slice(0, 2), timeoutMs: o.timeoutMs ?? AUTO_TIMEOUT_MS }), source: "osm" };
  } catch (e) {
    if (o.signal?.aborted) throw e;
    const why = e instanceof Error ? e.message : String(e);
    return { spots: await findParkingGoogle({ ...o, key: o.googleKey }), source: "google", fallback: why };
  }
}
