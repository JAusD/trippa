import {
  ITEM_SCHEMAS, Trip, type ItemKind, type Stage, type ItemOf, type TripBundle, type Trip as TripT,
} from "./schema.js";

/**
 * Speicherschicht. Die App, der MCP-Server und das Importskript sprechen nur mit diesem Interface.
 * Umsetzungen: FirestoreStore (zentral, live) und FileStore (lokale JSON-Dateien für Tests und offline).
 */
export interface Store {
  listTrips(): Promise<TripT[]>;
  getTrip(tripId: string): Promise<TripBundle | null>;
  putTrip(trip: TripT): Promise<void>;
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
export function normalizeBundle(b: TripBundle): TripBundle {
  return { ...b, stages: b.stages.map((s) => normalizeStage(s)) };
}

export function validateTrip(t: unknown): TripT {
  return Trip.parse(t);
}

export async function getItem<K extends ItemKind>(store: Store, tripId: string, kind: K, itemId: string): Promise<ItemOf<K> | null> {
  const b = await store.getTrip(tripId);
  if (!b) return null;
  return ((b[kind] as ItemOf<K>[]).find((x) => x.id === itemId) ?? null);
}
