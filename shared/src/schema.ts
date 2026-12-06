import { z } from "zod";

export const Priority = z.enum(["Must", "Should", "Could"]);
export const DogPolicy = z.enum(["ja", "teils", "nein", "unklar"]);
export const OpenStatus = z.enum(["offen", "geschlossen", "unbekannt"]);
export const Verified = z.enum(["quelle", "web", "selbst"]);
export const SourceKind = z.enum(["park4night", "ioverlander", "eigene", "andere"]);

const lat = z.number().min(-90).max(90);
const lon = z.number().min(-180).max(180);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Datum als JJJJ-MM-TT");

export const Link = z.object({ label: z.string().min(1), url: z.url() });

export const Category = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  icon: z.string().min(1),
});

export const Vehicle = z.object({
  lengthM: z.number().positive(),
  heightM: z.number().positive(),
  weightT: z.number().positive(),
  lengthWithRackM: z.number().positive().optional(),
  /** Breite für das Routing; ohne Angabe nimmt der Routing-Dienst seinen Standard (Lkw meist 2,6 m). */
  widthM: z.number().positive().optional(),
  /** Gewicht bei wenig Beladung, für eine zweite Routenvariante (Standard im Routing: 3,5 t). */
  lightWeightT: z.number().positive().optional(),
  dog: z.boolean(),
});

/**
 * Berechnete Route einer Etappe. Gespeichert werden nur Routen von Stadia Maps (OpenStreetMap-Daten).
 * HERE-Routen dürfen laut HERE-Bedingungen höchstens 30 Tage zwischengespeichert werden;
 * die App hält sie deshalb nur im Browser (siehe shared/src/routing.ts).
 */
export const StageRoute = z.object({
  provider: z.enum(["stadia"]),
  /** Gewicht, mit dem gerechnet wurde (t). */
  weightT: z.number().positive(),
  /** Linie als Google-Polyline (Genauigkeit 5). */
  polyline: z.string(),
  km: z.number().nonnegative(),
  minutes: z.number().nonnegative(),
  /** Fingerabdruck aus Routenpunkten und Fahrzeug; weicht er ab, ist die Route veraltet. */
  fingerprint: z.string(),
  computedAt: z.string(),
  warnings: z.array(z.string()).default([]),
  /** Teilstrecken zwischen den Routenpunkten (fehlt bei älteren Routen). */
  legs: z.array(z.object({ km: z.number().nonnegative(), minutes: z.number().nonnegative() })).default([]),
});

/** Felder, die jeder gespeicherte Eintrag trägt (für Zusammenführen und Anzeige „wer hat was geändert“). */
export const Meta = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "nur Kleinbuchstaben, Ziffern und Bindestriche"),
  updatedAt: z.string(),
  updatedBy: z.string(),
});

export const Trip = Meta.extend({
  name: z.string().min(1),
  startDate: isoDate,
  endDate: isoDate,
  vehicle: Vehicle,
  members: z.array(z.string()).default([]),
  defaultMap: z.string().default("google"),
  poiCategories: z.array(Category),
  stayTypes: z.array(Category),
  note: z.string().optional(),
});

export const Stage = Meta.extend({
  day: z.number().int().positive(),
  date: isoDate.optional(),
  title: z.string().min(1),
  waypoints: z.array(z.tuple([lat, lon])).default([]),
  km: z.number().nonnegative().optional(),
  driveTime: z.string().optional(),
  stayId: z.string().optional(),
  poiIds: z.array(z.string()).default([]),
  optional: z.boolean().default(false),
  note: z.string().optional(),
  /** Berechnete Routen, je Anbieter und Gewicht höchstens eine. */
  routes: z.array(StageRoute).default([]),
});

export const Amenities = z.object({
  power: z.boolean().nullable().default(null),
  water: z.boolean().nullable().default(null),
  disposal: z.boolean().nullable().default(null),
  wc: z.boolean().nullable().default(null),
  shower: z.boolean().nullable().default(null),
});

export const Source = z.object({
  kind: SourceKind,
  id: z.string().optional(),
  url: z.url().optional(),
});

export const Stay = Meta.extend({
  name: z.string().min(1),
  lat,
  lon,
  type: z.string().min(1),
  region: z.string().optional(),
  source: Source.default({ kind: "eigene" }),
  amenities: Amenities.default({ power: null, water: null, disposal: null, wc: null, shower: null }),
  dogs: DogPolicy.default("unklar"),
  status: OpenStatus.default("unbekannt"),
  season: z.string().optional(),
  sizeWarning: z.string().optional(),
  sizeWarningShort: z.string().optional(),
  membership: z.string().optional(),
  price: z.string().optional(),
  sourceRating: z.number().min(0).max(5).optional(),
  sourceReviewCount: z.number().int().nonnegative().optional(),
  ownRating: z.number().int().min(1).max(5).optional(),
  verified: Verified.default("quelle"),
  note: z.string().optional(),
  links: z.array(Link).default([]),
});

export const Poi = Meta.extend({
  name: z.string().min(1),
  lat,
  lon,
  categories: z.array(z.string().min(1)).min(1),
  priority: Priority,
  dogs: DogPolicy.default("unklar"),
  region: z.string().optional(),
  /** Bezug zur Route, z. B. „Tag 3“, „Umweg 10 km ab Tag 1“, „abseits“. */
  routeRelation: z.string().optional(),
  day: z.number().int().positive().optional(),
  openingHours: z.string().optional(),
  note: z.string().optional(),
  links: z.array(Link).default([]),
});

export type Priority = z.infer<typeof Priority>;
export type DogPolicy = z.infer<typeof DogPolicy>;
export type Link = z.infer<typeof Link>;
export type Vehicle = z.infer<typeof Vehicle>;
export type Trip = z.infer<typeof Trip>;
export type Stage = z.infer<typeof Stage>;
export type StageRoute = z.infer<typeof StageRoute>;
export type Stay = z.infer<typeof Stay>;
export type Poi = z.infer<typeof Poi>;

export const ITEM_KINDS = ["stages", "stays", "pois"] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];
export type ItemOf<K extends ItemKind> = K extends "stages" ? Stage : K extends "stays" ? Stay : Poi;

export const ITEM_SCHEMAS = { stages: Stage, stays: Stay, pois: Poi } as const;

export interface TripBundle {
  trip: Trip;
  stages: Stage[];
  stays: Stay[];
  pois: Poi[];
}

export function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "eintrag";
}
