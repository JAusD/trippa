import type { Poi, Stay, TripBundle } from "@trippa/shared/browser";

export type Tab = "days" | "pois" | "sleep";
export type Selection = { kind: "stage"; day: number } | { kind: "poi"; id: string } | { kind: "stay"; id: string } | null;
export type AmenityKey = "power" | "water" | "disposal" | "wc" | "shower";

export interface PoiFilter { prio: Set<string>; cats: Set<string>; route: "alle" | "route" | "abseits" }
export interface StayFilter { types: Set<string>; minStars: number; amenities: Set<AmenityKey>; dogsOnly: boolean; hideClosed: boolean; fitsOnly: boolean }

export const PRIOS = ["Must", "Should", "Could"] as const;
export const PRIO_RADIUS = { Must: 30, Should: 24, Could: 18 } as const;

export const AMENITIES: [AmenityKey, string, string][] = [
  ["power", "Strom", "plug-zap"], ["water", "Wasser", "droplet"], ["disposal", "Entsorgung", "recycle"],
  ["wc", "WC", "toilet"], ["shower", "Dusche", "shower-head"],
];

export const DOG_TEXT = { ja: "Hund ja", teils: "Hund teils", nein: "kein Hund", unklar: "Hund unklar" } as const;

export function initialPoiFilter(b: TripBundle): PoiFilter {
  return { prio: new Set(PRIOS), cats: new Set(b.trip.poiCategories.map((c) => c.key)), route: "alle" };
}
export function initialStayFilter(b: TripBundle): StayFilter {
  return { types: new Set(b.trip.stayTypes.map((c) => c.key)), minStars: 0, amenities: new Set(), dogsOnly: false, hideClosed: false, fitsOnly: false };
}

/** Tag einer Sehenswürdigkeit: eigenes Feld oder Zuordnung in einer Etappe. */
export function poiDay(b: TripBundle, p: Poi): number | undefined {
  return p.day ?? b.stages.find((s) => s.poiIds.includes(p.id))?.day;
}

export function poiVisible(b: TripBundle, f: PoiFilter, p: Poi): boolean {
  if (!f.prio.has(p.priority)) return false;
  if (!p.categories.some((c) => f.cats.has(c))) return false;
  if (f.route === "alle") return true;
  return (f.route === "route") === (poiDay(b, p) !== undefined);
}

export function stayVisible(f: StayFilter, s: Stay): boolean {
  return f.types.has(s.type) &&
    (s.sourceRating ?? 0) >= f.minStars &&
    [...f.amenities].every((k) => s.amenities[k] === true) &&
    (!f.dogsOnly || s.dogs === "ja" || s.dogs === "teils") &&
    (!f.hideClosed || s.status !== "geschlossen") &&
    (!f.fitsOnly || !s.sizeWarning);
}

/** Chip-Logik aus der Schottland-Karte: sind alle an, zeigt ein Tipp nur diese eine; die letzte kann nicht aus. */
export function toggleExclusive<T>(set: Set<T>, all: T[], k: T): Set<T> {
  const n = new Set(set);
  if (n.size === all.length) return new Set([k]);
  if (n.has(k)) { n.delete(k); return n.size ? n : new Set(all); }
  n.add(k);
  return n;
}

export function groupBy<T>(items: T[], key: (t: T) => string): [string, T[]][] {
  const m = new Map<string, T[]>();
  for (const it of items) {
    const k = key(it);
    if (!m.has(k)) m.set(k, []);
    m.get(k)!.push(it);
  }
  return [...m.entries()];
}

export const fmtDate = (iso?: string) => {
  if (!iso) return "";
  const d = new Date(iso + "T12:00:00");
  return d.toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit" });
};
