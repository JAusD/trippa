import { z } from "zod";
import {
  AMENITY_ICONS, DogPolicy, Poi, Priority, Stage, Stay, Trip, Vehicle, VehicleProfile, defaultVehicle, newTrip, prefsText, stageVehicle, tripWith, sectionOf, sectionDayText, sectionsOf, sectionView, stageProviders, putSection, deleteSection, sectionIssues, dayInSection, handoverAt, applyChanges,
  NO_DIMENSIONS, PROVIDER_INFO, PinchCause, answerPinchCheck, googleMapsLink, osmLink, ROUTE_PROVIDERS, applyPatch, computeRoute, distanceKm, isStale, routePoints, routeWeights, slugify, storeRoute, toKml,
  COUNTRY_RESEARCH_GUIDE, Country, chosenCountries, loadCoder, normalizeTrip, researchContext, researchState, saveCountryInfo, tripCountries,
  type ItemKind, type RouteKeys, type RouteProviderId, type Store, type TripBundle,
} from "@trippa/shared";

/** Ein MCP-Werkzeug: Name, Beschreibung für die KI, Eingabeschema und Ausführung gegen die Speicherschicht. */
export interface ToolDef<S extends z.ZodRawShape = z.ZodRawShape> {
  name: string;
  title: string;
  description: string;
  input: S;
  readOnly?: boolean;
  run(ctx: Ctx, args: z.infer<z.ZodObject<S>>): Promise<unknown>;
}
export interface Ctx {
  store: Store;
  actor: string;
  /** Schlüssel der Routing-Dienste (TRIPPA_STADIA_KEY, TRIPPA_HERE_KEY). */
  routeKeys?: RouteKeys;
  /** Für Tests ersetzbar. */
  fetch?: Parameters<typeof computeRoute>[0]["fetch"];
}

const META = { id: true, updatedAt: true, updatedBy: true } as const;
const PoiFields = Poi.omit(META);
const StayFields = Stay.omit(META);
const StageFields = Stage.omit({ ...META, routes: true, pinchChecks: true }); // Routen nur über compute_route, Aufträge über answer_pinch_check
const tripId = z.string().describe("ID der Reise, z. B. schottland-2027 (siehe list_trips)");
const unset = z.array(z.string()).optional().describe("Optionale Felder, die entfernt werden sollen");

function def<S extends z.ZodRawShape>(d: ToolDef<S>): ToolDef<S> { return d; }

async function bundle(ctx: Ctx, id: string): Promise<TripBundle> {
  const b = await ctx.store.getTrip(id);
  if (!b) throw new Error(`Reise „${id}“ nicht gefunden. Verfügbare Reisen mit list_trips abfragen.`);
  return b;
}

function uniqueId(base: string, taken: { id: string }[]): string {
  const ids = new Set(taken.map((x) => x.id));
  let id = base, i = 2;
  while (ids.has(id)) id = `${base}-${i++}`;
  return id;
}

const now = () => new Date().toISOString();
const stageId = (day: number) => `tag-${String(day).padStart(2, "0")}`;

function checkCategories(b: TripBundle, cats: string[]) {
  const known = new Set(b.trip.poiCategories.map((c) => c.key));
  const bad = cats.filter((c) => !known.has(c));
  if (bad.length) throw new Error(`Unbekannte Kategorie: ${bad.join(", ")}. Erlaubt: ${[...known].join(", ")} (neue mit update_trip anlegen).`);
}
function checkStayType(b: TripBundle, t: string) {
  const known = b.trip.stayTypes.map((c) => c.key);
  if (!known.includes(t)) throw new Error(`Unbekannter Platztyp „${t}“. Erlaubt: ${known.join(", ")}.`);
}

async function patchItem(ctx: Ctx, tid: string, kind: ItemKind, id: string, patch: Record<string, unknown>, unsetFields: string[] = []) {
  const b = await bundle(ctx, tid);
  const cur = (b[kind] as { id: string }[]).find((x) => x.id === id);
  if (!cur) throw new Error(`${kind}/${id} nicht gefunden.`);
  const p: Record<string, unknown> = { ...patch };
  for (const f of unsetFields) p[f] = null;
  if (kind === "pois" && Array.isArray(p.categories)) checkCategories(b, p.categories as string[]);
  if (kind === "stays" && typeof p.type === "string") checkStayType(b, p.type);
  const next = applyPatch(kind, cur as any, p, ctx.actor);
  await ctx.store.putItem(tid, kind, next as any);
  return next;
}

/** Kurzform für Listen, damit die KI nicht mit allen Feldern überflutet wird. */
const poiShort = (p: Poi) => ({ id: p.id, name: p.name, priority: p.priority, categories: p.categories, day: p.day, routeRelation: p.routeRelation, dogs: p.dogs, lat: p.lat, lon: p.lon });
const stayShort = (s: Stay) => ({
  id: s.id, name: s.name, type: s.type, region: s.region, dogs: s.dogs, status: s.status,
  amenities: Object.entries(s.amenities).filter(([, v]) => v).map(([k]) => (AMENITY_ICONS as any)[k].label),
  rating: s.sourceRating, warning: s.sizeWarningShort, membership: s.membership, verified: s.verified, lat: s.lat, lon: s.lon,
});

export const TOOLS = [
  def({
    name: "list_trips", title: "Reisen auflisten", readOnly: true,
    description: "Listet alle Reisen mit ID, Name und Zeitraum.",
    input: {},
    async run(ctx) {
      return (await ctx.store.listTrips()).map((t) => ({ id: t.id, name: t.name, startDate: t.startDate, endDate: t.endDate }));
    },
  }),

  def({
    name: "get_trip", title: "Reise lesen", readOnly: true,
    description: "Liest eine Reise. Standard ist eine kompakte Übersicht (Etappen mit Nachtplatz und POI-Namen, Kategorien, Fahrzeug). Mit full=true kommen alle Felder aller Einträge.",
    input: { tripId, full: z.boolean().default(false) },
    async run(ctx, { tripId: id, full }) {
      const b = await bundle(ctx, id);
      if (full) return { ...b, stages: b.stages.map((s) => ({ ...s, routes: s.routes.map((r) => ({ ...r, polyline: `(${r.polyline.length} Zeichen)` })) })) };
      const poi = new Map(b.pois.map((p) => [p.id, p]));
      const stay = new Map(b.stays.map((s) => [s.id, s]));
      return {
        trip: { id: b.trip.id, name: b.trip.name, startDate: b.trip.startDate, endDate: b.trip.endDate, note: b.trip.note },
        vehicles: b.trip.vehicles.map((v) => ({ ...v, default: v.id === defaultVehicle(b.trip).id || undefined, prefsText: prefsText(v.prefs) || undefined })),
        sections: sectionsOf(b.trip).length ? sectionsOf(b.trip).map((x) => ({ ...x, startDay: undefined, days: sectionDayText(b, x.id) })) : undefined,
        sectionIssues: sectionIssues(b.trip).length ? sectionIssues(b.trip).map((i) => i.text) : undefined,
        poiCategories: b.trip.poiCategories.map((c) => c.key),
        stayTypes: b.trip.stayTypes.map((c) => c.key),
        counts: { stages: b.stages.length, pois: b.pois.length, stays: b.stays.length },
        stages: b.stages.map((s) => ({
          day: s.day, date: s.date, title: s.title, section: sectionOf(b.trip, s)?.id, dayInSection: dayInSection(b.trip, s)?.n, handoverFrom: handoverAt(b.trip, s)?.from.id, vehicleId: s.vehicleId, km: s.km, driveTime: s.driveTime, optional: s.optional || undefined,
          stay: s.stayId ? { id: s.stayId, name: stay.get(s.stayId)?.name } : null,
          pois: s.poiIds.map((pid) => ({ id: pid, name: poi.get(pid)?.name, priority: poi.get(pid)?.priority })),
          routes: s.routes.length ? s.routes.map((r) => ({ provider: r.provider, weightT: r.weightT, km: r.km, minutes: r.minutes, stale: isStale(b, s, r) || undefined })) : undefined,
          pinchChecks: s.pinchChecks.length ? { offen: s.pinchChecks.filter((c) => c.status === "offen").length, erledigt: s.pinchChecks.filter((c) => c.status === "erledigt").length } : undefined,
        })),
      };
    },
  }),

  def({
    name: "find_items", title: "POIs oder Plätze suchen", readOnly: true,
    description: "Filtert Sehenswürdigkeiten (kind=pois) oder Übernachtungsplätze (kind=stays) einer Reise. Alle Filter sind optional und werden kombiniert. Liefert Kurzform; Details mit get_item.",
    input: {
      tripId,
      kind: z.enum(["pois", "stays"]),
      text: z.string().optional().describe("Teil des Namens, der Region oder der Notiz"),
      priority: z.array(Priority).optional().describe("nur pois"),
      category: z.array(z.string()).optional().describe("nur pois: Kategorie-Schlüssel"),
      stayType: z.array(z.string()).optional().describe("nur stays"),
      day: z.number().int().optional().describe("pois: Tag der Etappe; stays: Nachtplatz dieses Tages"),
      dogs: z.array(DogPolicy).optional(),
      amenities: z.array(z.enum(["power", "water", "disposal", "wc", "shower"])).optional().describe("nur stays: alle müssen vorhanden sein"),
      minRating: z.number().optional().describe("nur stays: Mindestbewertung der Quelle"),
      noSizeWarning: z.boolean().optional().describe("nur stays: nur Plätze ohne Größen-/Zufahrtswarnung"),
      near: z.object({ lat: z.number(), lon: z.number(), radiusKm: z.number().positive() }).optional(),
      section: z.string().optional().describe("ID eines Abschnitts (get_trip): dort Eingeplantes und noch nicht Eingeplantes in seinem Gebiet, wie die App ihn zeigt"),
      limit: z.number().int().positive().max(500).default(50),
    },
    async run(ctx, a) {
      const all = await bundle(ctx, a.tripId);
      if (a.section && !sectionsOf(all.trip).some((x) => x.id === a.section)) throw new Error(`Abschnitt ${a.section} nicht gefunden. Abschnitte: ${sectionsOf(all.trip).map((x) => x.id).join(", ") || "keine"}.`);
      const b = sectionView(all, a.section);
      const t = a.text?.toLowerCase();
      const nearOk = (lat: number, lon: number) => !a.near || distanceKm(a.near.lat, a.near.lon, lat, lon) <= a.near.radiusKm;
      const withDist = <T extends { lat: number; lon: number }>(x: T) =>
        a.near ? { ...x, distanceKm: Math.round(distanceKm(a.near.lat, a.near.lon, x.lat, x.lon) * 10) / 10 } : x;
      if (a.kind === "pois") {
        const r = b.pois.filter((p) =>
          (!t || [p.name, p.region, p.note].some((v) => v?.toLowerCase().includes(t))) &&
          (!a.priority || a.priority.includes(p.priority)) &&
          (!a.category || p.categories.some((c) => a.category!.includes(c))) &&
          (a.day === undefined || p.day === a.day || b.stages.find((s) => s.day === a.day)?.poiIds.includes(p.id)) &&
          (!a.dogs || a.dogs.includes(p.dogs)) && nearOk(p.lat, p.lon));
        return { total: r.length, items: r.slice(0, a.limit).map(poiShort).map(withDist) };
      }
      const nightStay = a.day !== undefined ? b.stages.find((s) => s.day === a.day)?.stayId : undefined;
      const r = b.stays.filter((s) =>
        (!t || [s.name, s.region, s.note].some((v) => v?.toLowerCase().includes(t))) &&
        (!a.stayType || a.stayType.includes(s.type)) &&
        (a.day === undefined || s.id === nightStay) &&
        (!a.dogs || a.dogs.includes(s.dogs)) &&
        (!a.amenities || a.amenities.every((k) => s.amenities[k] === true)) &&
        (a.minRating === undefined || (s.sourceRating ?? 0) >= a.minRating) &&
        (!a.noSizeWarning || !s.sizeWarning) && nearOk(s.lat, s.lon));
      return { total: r.length, items: r.slice(0, a.limit).map(stayShort).map(withDist) };
    },
  }),

  def({
    name: "get_item", title: "Eintrag lesen", readOnly: true,
    description: "Liest einen einzelnen Eintrag (Etappe, Platz oder POI) mit allen Feldern.",
    input: { tripId, kind: z.enum(["stages", "stays", "pois"]), id: z.string() },
    async run(ctx, { tripId: tid, kind, id }) {
      const b = await bundle(ctx, tid);
      const it = (b[kind] as { id: string }[]).find((x) => x.id === id);
      if (!it) throw new Error(`${kind}/${id} nicht gefunden.`);
      return it;
    },
  }),

  def({
    name: "add_poi", title: "Sehenswürdigkeit anlegen",
    description: "Legt eine Sehenswürdigkeit an. Pflicht: name, lat, lon, categories (Schlüssel aus get_trip.poiCategories), priority (Must/Should/Could). Mit day wird sie der Etappe zugeordnet.",
    input: { tripId, ...PoiFields.shape, id: z.string().optional().describe("optional, sonst aus dem Namen erzeugt") },
    async run(ctx, { tripId: tid, id, ...fields }) {
      const b = await bundle(ctx, tid);
      checkCategories(b, fields.categories);
      const near = b.pois.find((p) => distanceKm(p.lat, p.lon, fields.lat, fields.lon) < 0.2 && p.name.toLowerCase() === fields.name.toLowerCase());
      if (near) throw new Error(`Gibt es schon: ${near.id}. Zum Ändern update_poi nutzen.`);
      const poi = Poi.parse({ ...fields, id: id ?? uniqueId(slugify(fields.name), b.pois), updatedAt: now(), updatedBy: ctx.actor });
      await ctx.store.putItem(tid, "pois", poi);
      if (poi.day) await linkToStage(ctx, b, poi.day, { poiId: poi.id });
      return poi;
    },
  }),

  def({
    name: "update_poi", title: "Sehenswürdigkeit ändern",
    description: "Ändert Felder einer Sehenswürdigkeit. Nur die angegebenen Felder werden geändert; unset entfernt optionale Felder.",
    input: { tripId, id: z.string(), patch: PoiFields.partial(), unset },
    async run(ctx, { tripId: tid, id, patch, unset: u }) {
      return patchItem(ctx, tid, "pois", id, patch, u);
    },
  }),

  def({
    name: "add_stay", title: "Übernachtungsplatz anlegen",
    description: "Legt einen Übernachtungsplatz an. Pflicht: name, lat, lon, type (aus get_trip.stayTypes). Für Park4Night: source={kind:'park4night', id, url} und nur die für die Planung nötigen Merkmale übernehmen (Ausstattung, Hund, Saison, Größenhinweis, Bewertung), keine Beschreibungstexte oder Fotos kopieren.",
    input: { tripId, ...StayFields.shape, id: z.string().optional().describe("optional; für Park4Night-Plätze wird p4n-<id> verwendet") },
    async run(ctx, { tripId: tid, id, ...fields }) {
      const b = await bundle(ctx, tid);
      checkStayType(b, fields.type);
      const base = id ?? (fields.source?.kind === "park4night" && fields.source.id ? `p4n-${fields.source.id}` : slugify(fields.name));
      if (b.stays.some((s) => s.id === base) && fields.source?.kind === "park4night") throw new Error(`Gibt es schon: ${base}. Zum Ändern update_stay nutzen.`);
      const stay = Stay.parse({ ...fields, id: uniqueId(base, b.stays), updatedAt: now(), updatedBy: ctx.actor });
      await ctx.store.putItem(tid, "stays", stay);
      return stay;
    },
  }),

  def({
    name: "update_stay", title: "Übernachtungsplatz ändern",
    description: "Ändert Felder eines Übernachtungsplatzes. amenities wird zusammengeführt (nur genannte Ausstattung ändert sich).",
    input: { tripId, id: z.string(), patch: StayFields.partial(), unset },
    async run(ctx, { tripId: tid, id, patch, unset: u }) {
      return patchItem(ctx, tid, "stays", id, patch, u);
    },
  }),

  def({
    name: "set_stage", title: "Etappe anlegen oder ersetzen",
    description: "Legt die Etappe für einen Tag an oder überschreibt sie vollständig. Für einzelne Änderungen update_stage nutzen.",
    input: { tripId, ...StageFields.shape },
    async run(ctx, { tripId: tid, ...fields }) {
      const b = await bundle(ctx, tid);
      // ID der vorhandenen Etappe dieses Tages behalten (nach eingefügten Anreisetagen trägt z. B. Tag 4 die ID tag-01)
      const id = b.stages.find((s) => s.day === fields.day)?.id ?? uniqueId(stageId(fields.day), b.stages);
      const st = Stage.parse({ ...fields, id, updatedAt: now(), updatedBy: ctx.actor });
      await assertRefs(b, st);
      await ctx.store.putItem(tid, "stages", st);
      return st;
    },
  }),

  def({
    name: "update_stage", title: "Etappe ändern",
    description: "Ändert Felder der Etappe eines Tages, z. B. Titel, km, Nachtplatz (stayId) oder die POI-Liste (poiIds) und das Fahrzeugprofil (vehicleId aus get_trip → vehicles; unset vehicleId = Standardprofil). Zum Hinzufügen einzelner POIs ist plan_on_stage einfacher.",
    input: { tripId, day: z.number().int().positive(), patch: StageFields.omit({ day: true }).partial(), unset },
    async run(ctx, { tripId: tid, day, patch, unset: u }) {
      const b = await bundle(ctx, tid);
      await assertRefs(b, patch);
      const st = b.stages.find((s) => s.day === day);
      if (!st) throw new Error(`Etappe für Tag ${day} gibt es nicht. Mit set_stage anlegen.`);
      return patchItem(ctx, tid, "stages", st.id, patch, u);
    },
  }),

  def({
    name: "plan_on_stage", title: "POI oder Nachtplatz einer Etappe zuordnen",
    description: "Ordnet einer Etappe eine Sehenswürdigkeit zu (poiId) und/oder setzt den Nachtplatz (stayId). removePoiId entfernt eine Zuordnung.",
    input: { tripId, day: z.number().int().positive(), poiId: z.string().optional(), stayId: z.string().optional(), removePoiId: z.string().optional() },
    async run(ctx, { tripId: tid, day, poiId, stayId, removePoiId }) {
      const b = await bundle(ctx, tid);
      return linkToStage(ctx, b, day, { poiId, stayId, removePoiId });
    },
  }),

  def({
    name: "compute_route", title: "Wohnmobil-Route berechnen",
    description: "Berechnet die echte Straßenroute einer Etappe mit den Fahrzeugmaßen (Höhe, Länge, Gewicht): vom Nachtplatz des Vortags über die eingeplanten POIs (in Reihenfolge) zum Nachtplatz. " +
      "Anbieter: stadia (OpenStreetMap, Valhalla-Lkw-Profil), here (kommerzielle Lkw-Daten) und google (nur Pkw, ohne Maße, als Vergleich). Fahrzeug ist das Profil der Etappe (vehicleId, sonst das Standardprofil der Reise) mit seinen Routing-Wünschen (Autobahn, unbefestigte Wege, Maut, Fähren). Gerechnet wird bei stadia und here mit dem zulässigen Gesamtgewicht und mit dem Leichtgewicht (Standard 3,5 t). " +
      "Stadia-Routen werden an der Etappe gespeichert (save=true; mit Gesamtgewicht auch km und Fahrzeit), HERE- und Google-Routen nur zurückgegeben, weil beide kein dauerhaftes Speichern erlauben. legs enthält km und Minuten je Teilstrecke (bei here auch tollEur). here liefert zusätzlich toll: Maut in Euro ohne Vignetten (eur), Mautsysteme, Länder und nötige Vignetten.",
    input: {
      tripId, day: z.number().int().positive(),
      providers: z.array(z.enum(ROUTE_PROVIDERS)).optional().describe("Standard: die Anbieter des Abschnitts der Etappe (ohne Abschnitt alle), soweit ein Schlüssel hinterlegt ist (stadia geht auch ohne)"),
      weightsT: z.array(z.number().positive()).optional().describe("Standard: zulässiges Gesamtgewicht und Leichtgewicht des Fahrzeugprofils der Etappe"),
      save: z.boolean().default(true),
    },
    async run(ctx, { tripId: tid, day, providers, weightsT, save }) {
      let b = await bundle(ctx, tid);
      const st = b.stages.find((s) => s.day === day);
      if (!st) throw new Error(`Etappe für Tag ${day} gibt es nicht.`);
      const keys = ctx.routeKeys ?? {};
      const prov: RouteProviderId[] = providers ?? stageProviders(b, st).filter((p) => p === "stadia" || keys[p]);
      const points = routePoints(b, st);
      const vehicle = stageVehicle(b, st);
      const out = [];
      for (const provider of prov) {
        for (const weightT of NO_DIMENSIONS.includes(provider) ? [0] : (weightsT ?? routeWeights(vehicle))) {
          try {
            const r = await computeRoute({ provider, points, vehicle, weightT, keys, fetch: ctx.fetch });
            let saved = false;
            if (save !== false && PROVIDER_INFO[provider].storable) {
              const ch = storeRoute(b, day, r, ctx.actor);
              if (ch.op === "put") { await ctx.store.putItem(tid, "stages", ch.item as Stage); b = { ...b, stages: b.stages.map((s) => (s.id === ch.item.id ? (ch.item as Stage) : s)) }; }
              saved = true;
            }
            out.push({ provider, weightT: weightT || undefined, km: r.km, minutes: r.minutes, legs: r.legs, warnings: r.warnings, toll: r.toll, saved });
          } catch (e) {
            out.push({ provider, weightT, error: e instanceof Error ? e.message : String(e) });
          }
        }
      }
      return { day, vehicle: { id: vehicle.id, name: vehicle.name, prefs: prefsText(vehicle.prefs) || undefined }, points: points.map((p) => p.label), routes: out };
    },
  }),

  def({
    name: "list_pinch_checks", title: "Engstellen-Recherchen auflisten", readOnly: true,
    description: "Listet Rechercheaufträge zu Engstellen, die in der App angelegt wurden. Eine Engstelle ist ein Abschnitt, den nur die leichte Route (z. B. 3,5 t) nimmt, während die schwere Route (zulässiges Gesamtgewicht) ihn meidet. " +
      "So erledigst du einen Auftrag: 1. Ort bestimmen (Straßen in roads, Koordinaten from/mid/to, Links). 2. Mit der Websuche nach dem Grund suchen: Brücken oder Straßen mit Gewichts-, Höhen-, Längen- oder Breitenbeschränkung, Lkw-Verbote, Baustellen und Sperrungen " +
      "(in Großbritannien z. B. one.network und die Seiten des Councils, in Deutschland Baustelleninfos der Länder), dazu den OSM-Befund in osm prüfen. HERE berücksichtigt aktuelle Sperrungen, Stadia (OpenStreetMap) nur eingetragene Beschränkungen. " +
      "3. Mit answer_pinch_check eine kurze deutsche Antwort mit Ursache, Gültigkeit und Quellen eintragen. Keine Inhalte aus Park4Night übernehmen.",
    input: { tripId, status: z.enum(["offen", "erledigt", "alle"]).default("offen") },
    async run(ctx, { tripId: tid, status }) {
      const b = await bundle(ctx, tid);
      const v = defaultVehicle(b.trip);
      const out = [];
      for (const s of b.stages) for (const c of s.pinchChecks) {
        if ((status ?? "offen") !== "alle" && c.status !== (status ?? "offen")) continue;
        out.push({
          day: s.day, stageTitle: s.title, checkId: c.id, status: c.status,
          vehicle: stageVehicle(b, s).id !== v.id ? (({ id, name, heightM, lengthM, widthM, weightT }) => ({ id, name, heightM, lengthM, widthM, weightT }))(stageVehicle(b, s)) : undefined,
          provider: PROVIDER_INFO[c.provider].label, lightT: c.lightT, heavyT: c.heavyT, km: c.km,
          from: c.from, mid: c.mid, to: c.to, roads: c.roads,
          osm: c.osm.map((f) => `${f.relevant ? "⚠ " : ""}${f.name ? f.name + ": " : ""}${f.reason} (${f.osm}, ${f.tag}=${f.value})`),
          note: c.note, requestedBy: c.requestedBy, requestedAt: c.requestedAt,
          links: { osm: osmLink(c.mid), google: googleMapsLink(c.mid) },
          answer: c.answer,
        });
      }
      return {
        vehicle: { heightM: v.heightM, lengthM: Math.max(v.lengthM, v.lengthWithRackM ?? 0), widthM: v.widthM, weightT: v.weightT, lightWeightT: v.lightWeightT ?? 3.5 },
        checks: out,
        hint: out.length ? undefined : "Keine Aufträge mit diesem Status.",
      };
    },
  }),

  def({
    name: "answer_pinch_check", title: "Engstellen-Recherche eintragen",
    description: "Trägt das Ergebnis einer Engstellen-Recherche ein und setzt den Auftrag auf erledigt. Die App zeigt die Antwort an der Engstelle. " +
      "summary: 1–4 Sätze auf Deutsch (was, wo, für wen, bis wann). cause: gewicht, hoehe, laenge, breite, lkw-verbot, baustelle, sperrung, datenfehler (Beschränkung in den Kartendaten falsch oder veraltet), sonstiges, unklar. " +
      "relevant: ja, wenn die Beschränkung das Fahrzeug mit zulässigem Gesamtgewicht betrifft, nein, wenn nicht (z. B. Datenfehler oder gilt nur für Lkw über 7,5 t), sonst unklar. sources: Links, auf die sich die Antwort stützt.",
    input: {
      tripId, day: z.number().int().positive(), checkId: z.string(),
      summary: z.string().min(1), cause: PinchCause, relevant: z.enum(["ja", "nein", "unklar"]),
      validUntil: z.string().optional().describe("Datum JJJJ-MM-TT, bis wann eine Baustelle oder Sperrung gilt"),
      sources: z.array(z.object({ label: z.string().min(1), url: z.string().url() })).default([]),
    },
    async run(ctx, { tripId: tid, day, checkId, ...a }) {
      const b = await bundle(ctx, tid);
      const ch = answerPinchCheck(b, day, checkId, { ...a, sources: a.sources ?? [] }, ctx.actor);
      if (ch.op === "put") await ctx.store.putItem(tid, "stages", ch.item as Stage);
      const st = (ch as { item: Stage }).item;
      return st.pinchChecks.find((c) => c.id === checkId);
    },
  }),

  def({
    name: "list_country_research", title: "Landesinfo-Recherche auflisten", readOnly: true,
    description: "Zeigt die Länder einer Reise (aus Route, Orten, Abschnitten und Auswahl in der App) mit dem Stand ihrer Landesinfo: " +
      "fehlt, angefragt (mit Frage), veraltet, faellig, aktuell. Dazu Fahrzeug, Haustiere und Reisemonate sowie die Anleitung (guide). " +
      "Länder mit fehlt, angefragt oder veraltet recherchieren und mit save_country_info speichern. Mit all=true auch aktuelle Länder.",
    input: { tripId, all: z.boolean().default(false) },
    async run(ctx, { tripId: tid, all }) {
      const b = await bundle(ctx, tid);
      const trip = normalizeTrip(b.trip);
      const countries = chosenCountries(tripCountries(await loadCoder(), b), trip);
      const items = researchState(trip, countries);
      const open = items.filter((i) => all || ["fehlt", "angefragt", "veraltet"].includes(i.state));
      return {
        ...researchContext(trip),
        countries: open,
        others: all ? undefined : items.filter((i) => !open.includes(i)).map((i) => `${i.country} (${i.state})`),
        guide: COUNTRY_RESEARCH_GUIDE,
        hint: open.length ? undefined : "Alle Länder der Reise haben eine aktuelle Landesinfo.",
      };
    },
  }),

  def({
    name: "save_country_info", title: "Landesinfo speichern",
    description: "Speichert die recherchierte Landesinfo eines Landes in der Reise (ersetzt den bisherigen Recherchestand dieses Landes, die mitgelieferten Hinweise bleiben) " +
      "und erledigt einen offenen Auftrag. Aufbau: id (ISO-Kürzel klein), name (deutsch), regions [{id, name}], basics {drivingSide, currency, emergency}, " +
      "notes [{id, topic, region?, title, text, appliesTo?, breeds?, validUntil?, todo?, sources [{label, url}], checkedAt, checkedBy, verified}]. Regeln siehe guide von list_country_research.",
    input: { tripId, country: Country },
    async run(ctx, { tripId: tid, country }) {
      const b = await bundle(ctx, tid);
      const ch = saveCountryInfo(b, country, ctx.actor);
      if (ch.op === "trip") await ctx.store.putTrip(ch.trip);
      return { saved: country.id, notes: country.notes.length, topics: [...new Set(country.notes.map((n) => n.topic))] };
    },
  }),

  def({
    name: "delete_item", title: "Eintrag löschen",
    description: "Löscht eine Etappe, einen Platz oder einen POI. Verweise aus Etappen werden mit entfernt.",
    input: { tripId, kind: z.enum(["stages", "stays", "pois"]), id: z.string() },
    async run(ctx, { tripId: tid, kind, id }) {
      const b = await bundle(ctx, tid);
      const ok = await ctx.store.deleteItem(tid, kind, id);
      if (!ok) throw new Error(`${kind}/${id} nicht gefunden.`);
      for (const s of b.stages) {
        if (kind === "pois" && s.poiIds.includes(id)) await patchItem(ctx, tid, "stages", s.id, { poiIds: s.poiIds.filter((x) => x !== id) });
        if (kind === "stays" && s.stayId === id) await patchItem(ctx, tid, "stages", s.id, {}, ["stayId"]);
      }
      return { deleted: `${kind}/${id}` };
    },
  }),

  def({
    name: "create_trip", title: "Reise anlegen",
    description: "Legt eine neue, leere Reise an. Fahrzeugprofile und Kategorien kommen aus der Vorlage (copyFrom: ID einer bestehenden Reise) oder sind Standardwerte (Wohnmobil 7,5 m / 3 m / 4,4 t mit Hund).",
    input: {
      name: z.string(), startDate: z.string(), endDate: z.string(),
      id: z.string().optional(), note: z.string().optional(),
      copyFrom: z.string().optional().describe("ID einer Reise, deren Fahrzeugprofile, Kategorien und Mitglieder übernommen werden"),
      vehicles: z.array(VehicleProfile).optional().describe("Fahrzeugprofile; überschreibt die Vorlage"),
      vehicle: Vehicle.optional().describe("veraltet: einzelnes Fahrzeug, wird zum Profil „standard“"),
    },
    async run(ctx, a) {
      const tpl = a.copyFrom ? (await bundle(ctx, a.copyFrom)).trip : undefined;
      const all = await ctx.store.listTrips();
      if (a.id && all.some((t) => t.id === a.id)) throw new Error(`Reise ${a.id} gibt es schon.`);
      let trip = newTrip({ name: a.name, startDate: a.startDate, endDate: a.endDate, note: a.note }, all, ctx.actor, tpl);
      if (a.id) trip = { ...trip, id: a.id };
      if (a.vehicles?.length) trip = tripWith(trip, { vehicles: a.vehicles, defaultVehicleId: a.vehicles[0]!.id }, ctx.actor);
      else if (a.vehicle && !tpl) trip = tripWith(trip, { vehicles: [{ ...a.vehicle, id: "standard", name: "Wohnmobil", prefs: { highways: "normal", unpaved: "normal", avoidTolls: false, avoidFerries: false } }], defaultVehicleId: "standard" }, ctx.actor);
      await ctx.store.putTrip(trip);
      return trip;
    },
  }),

  def({
    name: "update_trip", title: "Reise ändern",
    description: "Ändert Reisedaten: Name, Zeitraum, Fahrzeugprofile (vehicles: vollständige Liste mit id, name, Maßen und prefs; defaultVehicleId = Standardprofil), Mitglieder, Standardkarte, Notiz, Abschnitte oder die Kategorienlisten (poiCategories, stayTypes; jeweils vollständige Liste angeben). " +
      "Abschnitte besser mit set_section und delete_section pflegen (prüfen Überlappungen, erweitern den Reisezeitraum). sections (vollständige Liste) hat je Abschnitt id, name, startDate, endDate, countries (ISO-Kürzel wie FR), optional map (Karte der App: google, google-sat, osm, hell, topo), routeProviders (stadia, here, google) und staySources (bevorzugte Quellen für Plätze; bei der Platzsuche in diesem Abschnitt beachten). " +
      "Das Profil einer Etappe setzt update_stage mit vehicleId. prefs: highways bevorzugen|normal|meiden, unpaved meiden|normal|nutzen (Offroad), avoidTolls, avoidFerries. Das Feld vehicle ist veraltet und wird aus dem Standardprofil gesetzt.",
    input: { tripId, patch: Trip.omit(META).partial() },
    async run(ctx, { tripId: tid, patch }) {
      const b = await bundle(ctx, tid);
      const { vehicle: old, ...rest } = patch;
      // altes Format: einzelnes Fahrzeug ändert die Maße des Standardprofils
      if (old && !rest.vehicles) {
        const def = defaultVehicle(b.trip);
        rest.vehicles = b.trip.vehicles.map((v) => (v.id === def.id ? { ...v, ...old } : v));
      }
      const trip = tripWith(b.trip, rest as Partial<Trip>, ctx.actor);
      await ctx.store.putTrip(trip);
      return trip;
    },
  }),

  def({
    name: "set_section", title: "Abschnitt anlegen oder ändern",
    description: "Legt einen Abschnitt der Reise an (ohne id) oder ändert ihn (mit id), z. B. Anreise, ein Land oder Rückreise. Ein Abschnitt ist ein Zeitraum startDate bis endDate (JJJJ-MM-TT); " +
      "ob er vor oder nach anderen liegt, ergibt sich aus dem Datum, Etappen gehören über ihr Datum dazu. Abschnitte dürfen sich höchstens um einen Übergabetag überlappen (Ende des einen = Beginn des nächsten, z. B. Fähre oder Grenze; beide mindestens zwei Tage lang). Der Übergabetag zählt zum späteren Abschnitt (section), handoverFrom nennt den früheren. " +
      "Reicht er über die Reise hinaus, wird der Reisezeitraum erweitert: Für neue Tage entstehen leere Etappen, und liegt er davor, rückt die Zählung „Tag der Reise“ nach hinten (Daten der Etappen bleiben). " +
      "Die Antwort nennt Lücken (Tage ohne Abschnitt), die noch zu schließen sind.",
    input: {
      tripId, id: z.string().optional().describe("ID eines bestehenden Abschnitts (get_trip → sections)"),
      name: z.string(), startDate: z.string(), endDate: z.string(),
      countries: z.array(z.string()).optional().describe("ISO-Kürzel, z. B. FR"),
      map: z.string().optional().describe("Karte der App: google, google-sat, osm, hell, topo"),
      routeProviders: z.array(z.enum(ROUTE_PROVIDERS)).optional(),
      staySources: z.array(z.enum(["park4night", "ioverlander", "eigene", "andere"])).optional(),
      parkingSource: z.enum(["auto", "osm", "google"]).optional().describe("Quelle der Parkplatzsuche der App: auto (OpenStreetMap, bei Ausfall Google), osm, google; ohne Angabe wie die Reise"),
      note: z.string().optional(),
    },
    async run(ctx, { tripId: tid, ...f }) {
      const b = await bundle(ctx, tid);
      return saveSectionChanges(ctx, b, putSection(b, f, ctx.actor));
    },
  }),

  def({
    name: "delete_section", title: "Abschnitt löschen",
    description: "Löscht einen Abschnitt. Seine Etappen bleiben und liegen danach in keinem Abschnitt. Liegt er am Anfang oder Ende der Reise und sind seine Etappen leer, werden sie mit entfernt und der Reisezeitraum verkürzt.",
    input: { tripId, id: z.string() },
    async run(ctx, { tripId: tid, id }) {
      const b = await bundle(ctx, tid);
      return saveSectionChanges(ctx, b, deleteSection(b, id, ctx.actor));
    },
  }),

  def({
    name: "export_kml", title: "KML exportieren", readOnly: true,
    description: "Erzeugt eine KML-Datei (Text) der Reise mit Etappen, POIs und Plätzen für Google My Maps oder Google Earth.",
    input: { tripId },
    async run(ctx, { tripId: tid }) {
      return toKml(await bundle(ctx, tid));
    },
  }),
];

async function saveSectionChanges(ctx: Ctx, b: TripBundle, changes: ReturnType<typeof putSection>) {
  for (const c of changes) {
    if (c.op === "trip") await ctx.store.putTrip(c.trip);
    else if (c.op === "put") await ctx.store.putItem(b.trip.id, c.kind, c.item as never);
    else await ctx.store.deleteItem(b.trip.id, c.kind, c.id);
  }
  const nb = applyChanges(b, changes);
  return {
    startDate: nb.trip.startDate, endDate: nb.trip.endDate, stages: nb.stages.length,
    sections: sectionsOf(nb.trip).map((x) => ({ id: x.id, name: x.name, startDate: x.startDate, endDate: x.endDate, days: sectionDayText(nb, x.id) })),
    issues: sectionIssues(nb.trip).map((i) => i.text),
  };
}

async function assertRefs(b: TripBundle, s: { stayId?: string | null; poiIds?: string[] | null; vehicleId?: string | null }) {
  if (s.vehicleId && !b.trip.vehicles.some((v) => v.id === s.vehicleId)) throw new Error(`Fahrzeug ${s.vehicleId} nicht gefunden. Profile: ${b.trip.vehicles.map((v) => v.id).join(", ")}.`);
  if (s.stayId && !b.stays.some((x) => x.id === s.stayId)) throw new Error(`Platz ${s.stayId} nicht gefunden.`);
  const missing = (s.poiIds ?? []).filter((id) => !b.pois.some((p) => p.id === id));
  if (missing.length) throw new Error(`POIs nicht gefunden: ${missing.join(", ")}`);
}

async function linkToStage(ctx: Ctx, b: TripBundle, day: number, o: { poiId?: string; stayId?: string; removePoiId?: string }) {
  const st = b.stages.find((s) => s.day === day);
  if (!st) throw new Error(`Etappe für Tag ${day} gibt es nicht. Mit set_stage anlegen.`);
  if (o.stayId && !b.stays.some((x) => x.id === o.stayId)) throw new Error(`Platz ${o.stayId} nicht gefunden.`);
  if (o.poiId && !b.pois.some((x) => x.id === o.poiId) && !(await ctx.store.getTrip(b.trip.id))?.pois.some((x) => x.id === o.poiId)) {
    throw new Error(`POI ${o.poiId} nicht gefunden.`);
  }
  let poiIds = st.poiIds;
  if (o.poiId && !poiIds.includes(o.poiId)) poiIds = [...poiIds, o.poiId];
  if (o.removePoiId) poiIds = poiIds.filter((x) => x !== o.removePoiId);
  return patchItem(ctx, b.trip.id, "stages", st.id, { poiIds, ...(o.stayId ? { stayId: o.stayId } : {}) });
}
