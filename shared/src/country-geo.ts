import type { Trip, TripBundle } from "./schema.js";
import { sectionsOf } from "./sections.js";

/** Ein Land, das in einer Reise vorkommt. */
export interface TripCountry {
  /** ISO-3166-1-Alpha-2 in Kleinbuchstaben. */
  id: string;
  /** Teilgebiete, die vorkommen (nur für Länder mit eigenen Regeln, z. B. "sct"). */
  regions: string[];
  /** Nur durchfahren: kein Platz, keine Sehenswürdigkeit und kein Etappenziel dort. */
  transit: boolean;
  /** Von Hand hinzugefügt, nicht aus der Route abgeleitet. */
  manual?: boolean;
}

/**
 * Länder der Reise nach der Wahl von Hand (`trip.countryChoice`): abgeleitete ohne ausgeblendete,
 * dazu hinzugefügte (am Ende, als Reiseland).
 */
export function chosenCountries(derived: TripCountry[], trip: Pick<Trip, "countryChoice"> | { countryChoice?: Trip["countryChoice"] }): TripCountry[] {
  const add = trip.countryChoice?.add ?? [], hide = trip.countryChoice?.hide ?? [];
  const out = derived.filter((c) => !hide.includes(c.id));
  for (const id of add) if (!hide.includes(id) && !out.some((c) => c.id === id)) out.push({ id, regions: [], transit: false, manual: true });
  return out;
}

/** Teilgebiete, deren Regeln sich lohnen (country-coder liefert sie als „territory“). */
const REGION_IDS: Record<string, string> = { Q22: "sct", Q21: "eng", Q25: "wls", Q26: "nir" };

type Coder = {
  iso1A2Code: (p: [number, number]) => string | null;
  featuresContaining: (p: [number, number]) => { properties: { id: string } }[];
};

let coder: Promise<Coder> | null = null;

/**
 * Lädt country-coder erst bei Bedarf (rund 2 MB). Dadurch startet die App ohne diese Daten;
 * die Länderableitung wartet kurz, bis sie da sind.
 */
export function loadCoder(): Promise<Coder> {
  coder ??= import("@rapideditor/country-coder") as unknown as Promise<Coder>;
  return coder;
}

/** Land und Teilgebiet eines Punktes. */
export function locate(cc: Coder, lon: number, lat: number): { id: string; region?: string } | null {
  const code = cc.iso1A2Code([lon, lat]);
  if (!code) return null;
  let region: string | undefined;
  for (const f of cc.featuresContaining([lon, lat])) {
    const r = REGION_IDS[f.properties.id];
    if (r) { region = r; break; }
  }
  return { id: code.toLowerCase(), region };
}

/** Länder, die in den Abschnitten einer Reise eingetragen sind (ISO-Kürzel klein). */
export function sectionCountries(trip: Pick<Trip, "sections"> | { sections?: Trip["sections"] }): string[] {
  const out: string[] = [];
  for (const s of sectionsOf(trip)) for (const c of s.countries) {
    const id = c.toLowerCase();
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

/**
 * Länder einer Reise, aus Etappenpunkten, Plätzen und Sehenswürdigkeiten.
 * Länder, die in einem Abschnitt eingetragen sind, kommen immer vor und gelten nicht als Durchfahrt.
 * Reihenfolge: zuerst die Länder mit Zielen, dann reine Durchfahrten.
 */
export function tripCountries(cc: Coder, b: TripBundle): TripCountry[] {
  const found = new Map<string, { regions: Set<string>; stop: boolean }>();
  const add = (lat: number, lon: number, stop: boolean) => {
    const hit = locate(cc, lon, lat);
    if (!hit) return;
    const e = found.get(hit.id) ?? { regions: new Set<string>(), stop: false };
    if (hit.region) e.regions.add(hit.region);
    e.stop ||= stop;
    found.set(hit.id, e);
  };
  for (const st of b.stages) {
    const w = st.waypoints ?? [];
    w.forEach(([lat, lon], i) => add(lat, lon, i === 0 || i === w.length - 1));
  }
  for (const s of b.stays) add(s.lat, s.lon, true);
  for (const p of b.pois) add(p.lat, p.lon, true);
  for (const id of sectionCountries(b.trip)) {
    const e = found.get(id) ?? { regions: new Set<string>(), stop: false };
    e.stop = true;
    found.set(id, e);
  }
  return [...found.entries()]
    .map(([id, e]) => ({ id, regions: [...e.regions].sort(), transit: !e.stop }))
    .sort((a, b2) => Number(a.transit) - Number(b2.transit) || a.id.localeCompare(b2.id));
}

/** Monate, die eine Reise berührt (1–12), für die Filterung der Hinweise. */
export function tripMonths(startDate: string, endDate: string): number[] {
  const start = new Date(`${startDate}T00:00:00Z`), end = new Date(`${endDate}T00:00:00Z`);
  if (isNaN(start.getTime()) || isNaN(end.getTime()) || end < start) return [];
  const months: number[] = [];
  const cur = new Date(start);
  while (cur <= end && months.length < 12) {
    const m = cur.getUTCMonth() + 1;
    if (!months.includes(m)) months.push(m);
    cur.setUTCMonth(cur.getUTCMonth() + 1, 1);
  }
  return months.sort((a, b2) => a - b2);
}
