import {
  DEFAULT_ROUTE_PREFS, ITEM_SCHEMAS, Trip, type TripSection, type Vehicle, type VehicleProfile, type ItemKind, type Stage, type ItemOf, type TripBundle, type Trip as TripT,
} from "./schema.js";

/**
 * Speicherschicht. Die App, der MCP-Server und das Importskript sprechen nur mit diesem Interface.
 * Umsetzungen: FirestoreStore (zentral, live) und FileStore (lokale JSON-Dateien für Tests und offline).
 */
export interface Store {
  listTrips(): Promise<TripT[]>;
  getTrip(tripId: string): Promise<TripBundle | null>;
  putTrip(trip: TripT): Promise<void>;
  /** Löscht die Reise mit allen Etappen, Plätzen und Sehenswürdigkeiten. */
  deleteTrip(tripId: string): Promise<boolean>;
  putItem<K extends ItemKind>(tripId: string, kind: K, item: ItemOf<K>): Promise<void>;
  deleteItem(tripId: string, kind: ItemKind, itemId: string): Promise<boolean>;
}

export type Patch<T> = { [P in keyof T]?: T[P] | null };

/** Felder, die nicht über einen Patch geändert werden dürfen. */
const LOCKED = new Set(["id", "updatedAt", "updatedBy"]);

/** Wendet einen Patch an; `null` entfernt ein optionales Feld. Ergebnis wird gegen das Schema geprüft. */
export function applyPatch<K extends ItemKind>(kind: K, current: ItemOf<K>, patch: Record<string, unknown>, by: string): ItemOf<K> {
  const next: Record<string, unknown> = { ...current };
  for (const [k, v] of Object.entries(patch)) {
    if (LOCKED.has(k) || v === undefined) continue;
    if (v === null) delete next[k];
    else if (k === "amenities" && typeof v === "object") next[k] = { ...(current as any).amenities, ...v };
    else next[k] = v;
  }
  next.updatedAt = new Date().toISOString();
  next.updatedBy = by;
  return ITEM_SCHEMAS[kind].parse(next) as ItemOf<K>;
}

/**
 * Ergänzt Felder, die in älteren gespeicherten Einträgen fehlen (z. B. Stage.routes vor Phase 5).
 * Gelesen wird ohne Schema-Prüfung; ohne diese Ergänzung stürzen App und MCP bei alten Daten ab.
 */
export function normalizeStage<T extends Partial<Stage>>(s: T): T & Pick<Stage, "routes" | "poiIds" | "waypoints" | "pinchChecks"> {
  return { ...s, routes: s.routes ?? [], poiIds: s.poiIds ?? [], waypoints: s.waypoints ?? [], pinchChecks: s.pinchChecks ?? [] };
}
/** Fahrzeug für Reisen, die gar keine Angabe haben (wie der Standard von create_trip). */
export const STANDARD_VEHICLE: Vehicle = { lengthM: 7.5, heightM: 3.0, weightT: 4.4, lengthWithRackM: 8.0, dog: true };

/**
 * Ergänzt Felder, die in älteren Reisen fehlen. Vor den Fahrzeugprofilen hatte jede Reise genau ein
 * `vehicle`; daraus wird hier das Profil „standard“. So laufen alte Daten ohne Migration weiter.
 */
export function normalizeTrip<T extends Partial<TripT>>(t: T): T & TripT {
  const fix = (v: VehicleProfile): VehicleProfile => ({ ...v, prefs: { ...DEFAULT_ROUTE_PREFS, ...(v.prefs ?? {}) } });
  const vehicles: VehicleProfile[] = t.vehicles?.length
    ? t.vehicles.map(fix)
    : [fix({ ...(t.vehicle ?? STANDARD_VEHICLE), id: "standard", name: "Wohnmobil" } as VehicleProfile)];
  const defaultVehicleId = vehicles.some((v) => v.id === t.defaultVehicleId) ? t.defaultVehicleId! : vehicles[0]!.id;
  return {
    ...t, vehicles, defaultVehicleId,
    // Reisen von vor den Abschnitten haben das Feld nicht
    sections: normalizeSections(t),
    // Reisen von vor der Aufgabenliste
    tasks: t.tasks ?? [],
    // Reisen von vor den Haustieren
    pets: t.pets ?? [],
    // Reisen von vor der Länderwahl
    countryChoice: { add: t.countryChoice?.add ?? [], hide: t.countryChoice?.hide ?? [] },
    // Reisen von vor der Recherche über Claude
    countryInfo: t.countryInfo ?? [], countryRequests: t.countryRequests ?? [],
    members: t.members ?? [], poiCategories: t.poiCategories ?? [], stayTypes: t.stayTypes ?? [],
  } as T & TripT;
}

const plusDays = (iso: string, n: number) => {
  const d = new Date(iso + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * Abschnitte mit Zeitraum, nach Beginn sortiert. Abschnitte aus der ersten Version haben nur `startDay` und reichten
 * bis vor den nächsten; der erste galt ab Tag 1. Daraus werden hier Daten (Tag n = Reisebeginn + n − 1).
 */
function normalizeSections(t: Partial<TripT>): TripSection[] {
  const raw = t.sections ?? [];
  if (!raw.length) return [];
  const start = t.startDate ?? "2000-01-01", end = t.endDate ?? start;
  const legacy = [...raw].filter((s) => !s.startDate || !s.endDate).sort((a, b) => (a.startDay ?? 1) - (b.startDay ?? 1));
  const fixed = raw.map((s) => {
    if (s.startDate && s.endDate) return s;
    const i = legacy.indexOf(s), next = legacy[i + 1];
    const from = i === 0 ? start : plusDays(start, (s.startDay ?? 1) - 1);
    const to = next ? plusDays(start, (next.startDay ?? 1) - 2) : end;
    return { ...s, startDate: s.startDate ?? from, endDate: s.endDate ?? (to < from ? from : to) };
  });
  return fixed.sort((a, b) => a.startDate!.localeCompare(b.startDate!));
}

export function normalizeBundle(b: TripBundle): TripBundle {
  return { ...b, trip: normalizeTrip(b.trip), stages: b.stages.map((s) => normalizeStage(s)), stays: b.stays ?? [], pois: b.pois ?? [] };
}

export function validateTrip(t: unknown): TripT {
  return Trip.parse(t);
}

export async function getItem<K extends ItemKind>(store: Store, tripId: string, kind: K, itemId: string): Promise<ItemOf<K> | null> {
  const b = await store.getTrip(tripId);
  if (!b) return null;
  return ((b[kind] as ItemOf<K>[]).find((x) => x.id === itemId) ?? null);
}
