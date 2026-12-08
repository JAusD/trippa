import { z } from "zod";

export const Priority = z.enum(["Must", "Should", "Could"]);
export const DogPolicy = z.enum(["ja", "teils", "nein", "unklar"]);
export const OpenStatus = z.enum(["offen", "geschlossen", "unbekannt"]);
export const Verified = z.enum(["quelle", "web", "selbst"]);
export const SourceKind = z.enum(["park4night", "ioverlander", "searchforsites", "campercontact", "pincamp", "eigene", "andere"]);
export type SourceKind = z.infer<typeof SourceKind>;
/** Anzeigenamen der Quellen. */
export const SOURCE_LABEL: Record<SourceKind, string> = {
  park4night: "Park4Night", ioverlander: "iOverlander", searchforsites: "Searchforsites", campercontact: "Campercontact",
  pincamp: "PiNCAMP", eigene: "eigene", andere: "andere",
};

const lat = z.number().min(-90).max(90);
const lon = z.number().min(-180).max(180);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Datum als JJJJ-MM-TT");

export const Link = z.object({ label: z.string().min(1), url: z.url() });

// ---------- Landesinfo (Hinweise je Land; Anzeige und Logik in countries.ts) ----------

export const PetSpecies = z.enum(["hund", "katze"]);
export type PetSpecies = z.infer<typeof PetSpecies>;

/** Kapitel einer Landesinfo, in dieser Reihenfolge angezeigt. */
export const COUNTRY_TOPICS = [
  "sicherheit", "notfall", "einreise", "verkehr", "umweltzonen",
  "maut", "faehren", "nahverkehr", "wohnmobil", "haustiere", "alltag", "gesundheit",
] as const;
export const CountryTopic = z.enum(COUNTRY_TOPICS);
export type CountryTopic = (typeof COUNTRY_TOPICS)[number];

/** Ein einzelner Hinweis zu einem Land. Ohne Quelle gibt es keinen Hinweis. */
export const CountryNote = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "nur Kleinbuchstaben, Ziffern und Bindestriche"),
  topic: CountryTopic,
  /** Teilgebiet (z. B. "sct"); fehlt = gilt im ganzen Land. */
  region: z.string().optional(),
  title: z.string().min(1),
  text: z.string().min(1),
  /** Gilt nur für bestimmte Reisen; fehlende Angabe heißt „gilt immer“. */
  appliesTo: z.object({
    /** Nur ab diesem zulässigen Gesamtgewicht (t). */
    overWeightT: z.number().positive().optional(),
    /** Nur mit Hund an Bord. */
    dog: z.boolean().optional(),
    /** Nur mit einem Tier dieser Arten an Bord (z. B. ["hund", "katze"]). */
    species: z.array(PetSpecies).min(1).optional(),
    /** Nur mit einem Tier über diesem Gewicht (kg); Tiere ohne Gewichtsangabe zählen mit. */
    petOverKg: z.number().positive().optional(),
    /** Nur in diesen Monaten (1–12), z. B. Winterreifen. */
    months: z.array(z.number().int().min(1).max(12)).optional(),
  }).optional(),
  validUntil: isoDate.optional(),
  /**
   * Rassen bzw. Typen, die der Hinweis besonders betrifft (Kleinbuchstaben, Teilwort genügt). Gefiltert wird danach
   * nicht, weil Behörden oft nach Aussehen entscheiden; die App markiert aber Tiere, deren Rasse passt.
   */
  breeds: z.array(z.string().min(2)).optional(),
  /** Hinweis mit Aufgabe (z. B. „ETA beantragen“): erscheint abhakbar und in der Aufgabenliste der Reise. */
  todo: z.object({
    text: z.string().min(1),
    when: z.enum(["vorher", "unterwegs"]).default("vorher"),
  }).optional(),
  sources: z.array(Link).min(1, "mindestens eine Quelle"),
  checkedAt: isoDate,
  checkedBy: z.string().min(1),
  verified: Verified.default("web"),
  /** Prüffrist in Monaten; ohne Angabe gilt die Frist des Kapitels. */
  reviewMonths: z.number().int().positive().optional(),
});
export type CountryNote = z.infer<typeof CountryNote>;

/** Warnstatus aus einer amtlichen Quelle (Auswärtiges Amt, FCDO). */
export const Advisory = z.object({
  provider: z.enum(["aa", "fcdo"]),
  level: z.enum(["keine", "teilwarnung", "warnung", "situation", "unbekannt"]),
  /** Stand der Quelle (ISO-Zeit), soweit sie ihn nennt. */
  sourceUpdatedAt: z.string().optional(),
  fetchedAt: z.string(),
  url: z.url(),
  /** Kurzer Änderungshinweis der Quelle (FCDO `change_description`). */
  summary: z.string().optional(),
});
export type Advisory = z.infer<typeof Advisory>;

export const Country = z.object({
  /** ISO-3166-1-Alpha-2 in Kleinbuchstaben, z. B. "gb". */
  id: z.string().regex(/^[a-z]{2}$/),
  name: z.string().min(1),
  regions: z.array(z.object({ id: z.string().min(1), name: z.string().min(1) })).default([]),
  basics: z.object({
    drivingSide: z.enum(["links", "rechts"]).optional(),
    currency: z.string().optional(),
    emergency: z.string().optional(),
  }).default({}),
  notes: z.array(CountryNote).default([]),
});
export type Country = z.infer<typeof Country>;

/** Auftrag an Claude, die Landesinfo eines Landes (neu) zu recherchieren. Erledigt über den MCP-Server. */
export const CountryRequest = z.object({
  country: z.string().regex(/^[a-z]{2}$/),
  note: z.string().optional(),
  requestedAt: z.string(),
  requestedBy: z.string(),
});
export type CountryRequest = z.infer<typeof CountryRequest>;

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
 * Wünsche an die Route, je Fahrzeugprofil. Standardwerte = keine Vorgabe (so rechnete Trippa bisher).
 * Umsetzung je Anbieter in shared/src/routing.ts.
 */
export const RoutePrefs = z.object({
  /** Autobahnen und Schnellstraßen: bevorzugen, normal oder meiden. */
  highways: z.enum(["bevorzugen", "normal", "meiden"]).default("normal"),
  /** Unbefestigte Wege und Pisten: meiden, normal oder auch nutzen (Offroad, z. B. 4x4). */
  unpaved: z.enum(["meiden", "normal", "nutzen"]).default("normal"),
  avoidTolls: z.boolean().default(false),
  avoidFerries: z.boolean().default(false),
});
export const DEFAULT_ROUTE_PREFS = { highways: "normal", unpaved: "normal", avoidTolls: false, avoidFerries: false } as const;

/** Fahrzeugprofil einer Reise: Maße wie `Vehicle`, dazu Name und Routing-Wünsche. Wird je Etappe gewählt. */
export const VehicleProfile = Vehicle.extend({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "nur Kleinbuchstaben, Ziffern und Bindestriche"),
  name: z.string().min(1),
  prefs: RoutePrefs.default(DEFAULT_ROUTE_PREFS),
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

/** Vermutete Ursache einer Engstelle (Ergebnis der Recherche). */
export const PinchCause = z.enum(["gewicht", "hoehe", "laenge", "breite", "lkw-verbot", "baustelle", "sperrung", "datenfehler", "sonstiges", "unklar"]);

/** Beschränkung aus OpenStreetMap an einer Engstelle (lokale Prüfung über Overpass). */
export const OsmFinding = z.object({
  /** z. B. way/123456 */
  osm: z.string(),
  name: z.string().optional(),
  tag: z.string(),
  value: z.string(),
  /** Betrifft das Fahrzeug (mit zulässigem Gesamtgewicht und seinen Maßen). */
  relevant: z.boolean(),
  reason: z.string(),
});

/**
 * Rechercheauftrag zu einer Engstelle: Abschnitt, den nur die leichte Route nimmt.
 * Die App legt ihn an, Claude erledigt ihn über den MCP-Server (list_pinch_checks, answer_pinch_check).
 * Gespeichert werden nur Anfang, Mitte und Ende des Abschnitts, nicht die Route selbst
 * (HERE und Google erlauben kein dauerhaftes Speichern ihrer Routen).
 */
export const PinchCheck = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  provider: z.enum(["stadia", "here", "google"]),
  lightT: z.number().positive(),
  heavyT: z.number().positive(),
  km: z.number().nonnegative(),
  from: z.tuple([lat, lon]),
  mid: z.tuple([lat, lon]),
  to: z.tuple([lat, lon]),
  /** Straßennamen und -nummern entlang des Abschnitts (aus OSM). */
  roads: z.array(z.string()).default([]),
  osm: z.array(OsmFinding).default([]),
  /** Frage oder Hinweis der Person, die den Auftrag angelegt hat. */
  note: z.string().optional(),
  status: z.enum(["offen", "erledigt"]),
  requestedAt: z.string(),
  requestedBy: z.string(),
  answer: z.object({
    summary: z.string().min(1),
    cause: PinchCause,
    /** Gilt die Beschränkung für dieses Fahrzeug? */
    relevant: z.enum(["ja", "nein", "unklar"]),
    /** Bis wann die Beschränkung gilt (Baustellen, Sperrungen). */
    validUntil: isoDate.optional(),
    sources: z.array(Link).default([]),
    answeredAt: z.string(),
    answeredBy: z.string(),
  }).optional(),
});

/**
 * Quelle der Parkplatzsuche (shared/src/parking.ts): auto = OpenStreetMap, bei Ausfall Google;
 * osm = nur OpenStreetMap; google = nur Google Places (kostet je Abfrage).
 */
export const ParkingSource = z.enum(["auto", "osm", "google"]);

/** Routing-Anbieter (Liste und Beschreibung in shared/src/routing.ts). */
export const RouteProvider = z.enum(["stadia", "here", "google"]);

/**
 * Abschnitt einer Reise, z. B. Anreise, ein Land oder Rückreise: ein Zeitraum von `startDate` bis `endDate`.
 * Ob er vor oder nach einem anderen liegt, ergibt sich nur aus dem Datum; Etappen gehören über ihr Datum dazu.
 * Abschnitte dürfen sich nicht überlappen; Lücken zeigt die App als Hinweis (sectionIssues in sections.ts).
 * Einstellungen ohne Angabe erbt der Abschnitt von der Reise.
 */
export const TripSection = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "nur Kleinbuchstaben, Ziffern und Bindestriche"),
  name: z.string().min(1),
  /** Erster und letzter Tag (einschließlich). Fehlen bei Abschnitten aus der ersten Version; dann gilt startDay. */
  startDate: isoDate.optional(),
  endDate: isoDate.optional(),
  /**
   * Erster Tag der Reise im Abschnitt. Früher die einzige Angabe (Abschnitt reichte bis zum nächsten); heute nur
   * noch abgeleitet mitgeschrieben, damit ältere App-Versionen weiterlaufen.
   */
  startDay: z.number().int().positive().optional(),
  /** Länder als ISO-3166-Kürzel, z. B. ["FR", "ES"]. */
  countries: z.array(z.string().regex(/^[A-Z]{2}$/, "Länderkürzel mit zwei Großbuchstaben, z. B. FR")).default([]),
  /** Kartenanbieter der App (ID wie in app/src/providers.ts); ohne Angabe die Karte der Reise. */
  map: z.string().optional(),
  /** Routing-Anbieter dieses Abschnitts; ohne Angabe alle. */
  routeProviders: z.array(RouteProvider).min(1).optional(),
  /** Bevorzugte Quellen für Übernachtungsplätze (Hinweis für die Suche, z. B. über den MCP-Server). */
  staySources: z.array(SourceKind).min(1).optional(),
  /** Quelle der Parkplatzsuche in diesem Abschnitt; ohne Angabe wie die Reise. */
  parkingSource: ParkingSource.optional(),
  note: z.string().optional(),
});

/**
 * Aufgabe einer Reise, z. B. „ETA beantragen“. Eigene Aufgaben tragen keine Quelle; Aufgaben aus der Landesinfo
 * verweisen auf ihren Hinweis (`source`). Solche Vorschläge erscheinen in der Liste, auch wenn sie hier noch fehlen;
 * gespeichert wird ein Eintrag erst, wenn jemand ihn abhakt oder als „entfällt“ markiert.
 */
export const TripTask = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "nur Kleinbuchstaben, Ziffern und Bindestriche"),
  text: z.string().min(1),
  status: z.enum(["offen", "erledigt", "entfaellt"]).default("offen"),
  /** Vor der Reise oder unterwegs zu erledigen. */
  when: z.enum(["vorher", "unterwegs"]).default("vorher"),
  /** Herkunft aus der Landesinfo: Land (ISO klein) und ID des Hinweises. */
  source: z.object({ country: z.string().regex(/^[a-z]{2}$/), noteId: z.string().min(1) }).optional(),
  doneAt: z.string().optional(),
  doneBy: z.string().optional(),
});

/**
 * Haustier auf der Reise. Art, Rasse und Gewicht entscheiden über Einreiseregeln (z. B. verbotene Hundetypen
 * im Vereinigten Königreich, Kategorie-Hunde in Frankreich) und Fährbedingungen.
 */
export const Pet = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "nur Kleinbuchstaben, Ziffern und Bindestriche"),
  species: PetSpecies,
  name: z.string().min(1),
  /** Rasse oder Mischung, frei eingegeben (z. B. „Labrador-Mix“). */
  breed: z.string().optional(),
  weightKg: z.number().positive().optional(),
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
  /**
   * Altes Einzelfahrzeug. Neue Daten nutzen `vehicles`; die App schreibt hier weiter die Maße des
   * Standardprofils, damit ältere App- und MCP-Versionen weiterlaufen. Alte Reisen ohne `vehicles`
   * bekommen beim Lesen daraus das Profil „standard“ (normalizeTrip in store.ts).
   */
  vehicle: Vehicle.optional(),
  /** Fahrzeugprofile der Reise (z. B. „WoMo groß, Autobahn bevorzugen“, „4x4 klein, auch Pisten“). */
  vehicles: z.array(VehicleProfile).default([]),
  /** Profil für Etappen ohne eigene Wahl; ohne Angabe das erste Profil. */
  defaultVehicleId: z.string().optional(),
  members: z.array(z.string()).default([]),
  defaultMap: z.string().default("google"),
  /** Quelle der Parkplatzsuche; ohne Angabe „auto“ (OpenStreetMap, bei Ausfall Google). */
  parkingSource: ParkingSource.optional(),
  /** Abschnitte der Reise (z. B. je Land) mit eigener Karte und eigenen Datenquellen; leer = keine Unterteilung. */
  sections: z.array(TripSection).default([]),
  /** Aufgaben der Reise (eigene und abgehakte aus der Landesinfo). */
  tasks: z.array(TripTask).default([]),
  /**
   * Haustiere der Reise. Leer bei alten Reisen: dann gilt weiter `dog` des Fahrzeugs (siehe tripPets in edit.ts).
   */
  pets: z.array(Pet).default([]),
  /**
   * Von Hand gewählte Länder der Landesinfo (ISO klein): `add` kommt zu den aus der Route abgeleiteten
   * Ländern dazu, `hide` blendet abgeleitete aus. Fehlt bei alten Reisen.
   */
  countryChoice: z.object({
    add: z.array(z.string().regex(/^[a-z]{2}$/)).default([]),
    hide: z.array(z.string().regex(/^[a-z]{2}$/)).default([]),
  }).default({ add: [], hide: [] }),
  /**
   * Von Claude recherchierte Landesinfos (über den MCP-Server, save_country_info). Ergänzen die mitgelieferten
   * Hinweise in country-data.ts; bei gleicher Hinweis-ID gilt der neuere Stand (countryFor in country-data.ts).
   */
  countryInfo: z.array(Country).default([]),
  /** Offene Rechercheaufträge (Länder, die neu recherchiert werden sollen). */
  countryRequests: z.array(CountryRequest).default([]),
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
  /** Fahrzeugprofil dieser Etappe (ID aus trip.vehicles); ohne Angabe gilt das Standardprofil der Reise. */
  vehicleId: z.string().optional(),
  /** Berechnete Routen, je Anbieter und Gewicht höchstens eine. */
  routes: z.array(StageRoute).default([]),
  /** Rechercheaufträge zu Engstellen dieser Etappe. */
  pinchChecks: z.array(PinchCheck).default([]),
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
export type RoutePrefs = z.infer<typeof RoutePrefs>;
export type VehicleProfile = z.infer<typeof VehicleProfile>;
export type Trip = z.infer<typeof Trip>;
export type Pet = z.infer<typeof Pet>;
export type TripSection = z.infer<typeof TripSection>;
export type ParkingSource = z.infer<typeof ParkingSource>;
export type TripTask = z.infer<typeof TripTask>;
export type Stage = z.infer<typeof Stage>;
export type StageRoute = z.infer<typeof StageRoute>;
export type PinchCheck = z.infer<typeof PinchCheck>;
export type OsmFinding = z.infer<typeof OsmFinding>;
export type PinchCause = z.infer<typeof PinchCause>;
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
  /**
   * Nur in einem Ausschnitt (Abschnitt, siehe sectionView): die Etappe vor der ersten Etappe des Ausschnitts.
   * Ihr Nachtplatz ist der Startpunkt der ersten Etappe; ohne sie änderte sich deren Route.
   */
  before?: Stage;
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
