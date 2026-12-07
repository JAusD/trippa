import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_POI_CATEGORIES, DEFAULT_STAY_TYPES, Trip, applyChanges, deleteSection, newPoi, newStage, newStay, normalizeTrip,
  planPoi, putSection, routeFingerprint, routePoints, sectionDayText, sectionOf, sectionView, setNight, stageProviders, stageVehicle,
  tripVariants, type TripBundle,
} from "../src/index.js";

/** Reise mit vier Tagen: Tag 1–2 in Frankreich, Tag 3–4 in Spanien (noch ohne Abschnitte). */
function bundle(): TripBundle {
  const trip = Trip.parse({
    id: "fr-es", name: "Frankreich und Spanien", startDate: "2028-05-01", endDate: "2028-05-10",
    vehicle: { lengthM: 7.5, heightM: 3, weightT: 4.4, dog: true },
    poiCategories: DEFAULT_POI_CATEGORIES, stayTypes: DEFAULT_STAY_TYPES, updatedAt: "x", updatedBy: "x",
  });
  let b: TripBundle = { trip, stages: [], stays: [], pois: [] };
  for (let i = 0; i < 4; i++) b = applyChanges(b, [{ op: "put", kind: "stages", item: newStage(b, "t") }]);
  const places: [string, number, number][] = [["Lyon", 45.76, 4.84], ["Avignon", 43.95, 4.8], ["Girona", 41.98, 2.82], ["Valencia", 39.47, -0.38]];
  for (const [name, lat, lon] of places) b = applyChanges(b, [{ op: "put", kind: "stays", item: newStay(b, { name, lat, lon, type: "Campingplatz" }, "t") }]);
  b.stays.forEach((s, i) => { b = applyChanges(b, setNight(b, i + 1, s.id, "t")); });
  // eingeplant an Tag 1 und Tag 4, dazu zwei freie: eine bei Girona, eine weit weg in Schottland
  const p1 = newPoi(b, { name: "Pont du Gard", lat: 43.95, lon: 4.53, categories: ["kultur"], priority: "Must" }, "t");
  const p4 = newPoi(b, { name: "Ciutat de les Arts", lat: 39.45, lon: -0.35, categories: ["kultur"], priority: "Should" }, "t");
  const free = newPoi(b, { name: "Besalú", lat: 42.2, lon: 2.7, categories: ["kultur"], priority: "Could" }, "t");
  const far = newPoi(b, { name: "Glencoe", lat: 56.68, lon: -5.1, categories: ["natur"], priority: "Must" }, "t");
  b = applyChanges(b, [p1, p4, free, far].map((item) => ({ op: "put" as const, kind: "pois" as const, item })));
  b = applyChanges(b, planPoi(b, p1.id, 1, "t"));
  return applyChanges(b, planPoi(b, p4.id, 4, "t"));
}

test("Alte Reise ohne Abschnitte: kein Abschnitt, Ansicht ist die ganze Reise", () => {
  const b = bundle();
  const raw = { ...b.trip } as Record<string, unknown>;
  delete raw.sections;
  const old = { ...b, trip: raw as unknown as TripBundle["trip"] };
  assert.deepEqual(normalizeTrip(old.trip).sections, []);
  assert.equal(sectionOf(old.trip, 2), undefined);
  assert.equal(sectionView(old, "gibt-es-nicht"), old);
  assert.deepEqual(stageProviders(old, old.stages[0]!), ["stadia", "here", "google"]);
});

test("Abschnitte anlegen: Tage, Ausschnitt mit Gebiet und unveränderter Route", () => {
  let b = bundle();
  b = applyChanges(b, [putSection(b, { name: "Spanien", startDay: 3, countries: ["es"], routeProviders: ["stadia"], map: "osm" }, "t")]);
  b = applyChanges(b, [putSection(b, { name: "Frankreich", startDay: 1, countries: ["FR"] }, "t")]);
  assert.deepEqual(b.trip.sections.map((s) => s.id), ["frankreich", "spanien"]);
  assert.deepEqual(b.trip.sections[1]!.countries, ["ES"]);
  assert.equal(b.trip.sections[0]!.map, undefined);
  assert.equal(sectionOf(b.trip, 2)?.id, "frankreich");
  assert.equal(sectionOf(b.trip, 4)?.id, "spanien");
  assert.equal(sectionDayText(b, "spanien"), "Tag 3–4");

  const es = sectionView(b, "spanien");
  assert.deepEqual(es.stages.map((s) => s.day), [3, 4]);
  assert.equal(es.before?.day, 2);
  // Nachtplatz vor dem Abschnitt (Avignon) ist Start, eigene Nächte dabei
  assert.deepEqual(es.stays.map((s) => s.name).sort(), ["Avignon", "Girona", "Valencia"]);
  // eingeplant an Tag 4 und frei im Gebiet; Tag-1-POI und Schottland fehlen
  assert.deepEqual(es.pois.map((p) => p.name).sort(), ["Besalú", "Ciutat de les Arts"]);
  // Route der ersten Etappe im Ausschnitt gleich wie in der ganzen Reise
  const st = es.stages[0]!;
  assert.deepEqual(routePoints(es, st), routePoints(b, st));
  assert.equal(routeFingerprint(routePoints(es, st), stageVehicle(es, st), 4.4), routeFingerprint(routePoints(b, st), stageVehicle(b, st), 4.4));

  // Routing-Anbieter je Abschnitt
  assert.deepEqual(stageProviders(b, b.stages[3]!), ["stadia"]);
  assert.deepEqual(stageProviders(b, b.stages[0]!), ["stadia", "here", "google"]);
  assert.deepEqual(tripVariants(es).map((v) => v.provider), ["stadia", "stadia"]);
  assert.ok(tripVariants(b).some((v) => v.provider === "here"));
});

test("Abschnitte: gleicher Starttag abgelehnt, Löschen gibt die Tage an den vorigen", () => {
  let b = bundle();
  b = applyChanges(b, [putSection(b, { name: "Frankreich", startDay: 1 }, "t")]);
  b = applyChanges(b, [putSection(b, { name: "Spanien", startDay: 3 }, "t")]);
  assert.throws(() => putSection(b, { name: "Katalonien", startDay: 3 }, "t"), /beginnen beide an Tag 3/);
  assert.throws(() => putSection(b, { name: "", startDay: 2 }, "t"), /Namen/);
  b = applyChanges(b, [deleteSection(b, "spanien", "t")]);
  assert.equal(sectionOf(b.trip, 4)?.id, "frankreich");
  assert.equal(sectionView(b, "frankreich").stages.length, 4);
});

test("Tage vor dem ersten Abschnitt gehören zu keinem", () => {
  let b = bundle();
  b = applyChanges(b, [putSection(b, { name: "Spanien", startDay: 3 }, "t")]);
  assert.equal(sectionOf(b.trip, 1), undefined);
  assert.equal(sectionView(b, "spanien").stages.length, 2);
});
