import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_POI_CATEGORIES, DEFAULT_STAY_TYPES, Trip, addSection, applyChanges, deleteSection, newStage, sectionMoves, sectionMovesText, suggestedDays, newPoi, newStage, newStay, normalizeTrip,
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
  // erster Abschnitt ab Tag 3: Tag 1–2 werden automatisch ein Abschnitt („Frankreich“)
  b = applyChanges(b, [putSection(b, { name: "Spanien", startDay: 3, countries: ["es"], routeProviders: ["stadia"], map: "osm", restName: "Frankreich" }, "t")]);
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
  assert.throws(() => putSection(b, { name: "Katalonien", startDay: 3 }, "t"), /An Tag 3 beginnt schon „Spanien“/);
  assert.throws(() => putSection(b, { name: "Portugal", startDay: 9 }, "t"), /nur 4 Tage/);
  // Grenze verschieben: nicht vor den vorigen Abschnitt; der erste bleibt an Tag 1
  assert.throws(() => putSection(b, { id: "spanien", name: "Spanien", startDay: 1 }, "t"), /nach „Frankreich“ beginnen/);
  const moved = applyChanges(b, [putSection(b, { id: "spanien", name: "Spanien", startDay: 2 }, "t")]);
  assert.deepEqual(sectionMovesText(sectionMoves(b.stages.map((s) => s.day), b.trip, moved.trip)), ["Tag 2 wechselt von Frankreich zu Spanien"]);
  assert.equal(applyChanges(b, [putSection(b, { id: "frankreich", name: "Frankreich", startDay: 2 }, "t")]).trip.sections[0]!.startDay, 1);
  assert.throws(() => putSection(b, { name: "", startDay: 2 }, "t"), /Namen/);
  b = applyChanges(b, [deleteSection(b, "spanien", "t")]);
  assert.equal(sectionOf(b.trip, 4)?.id, "frankreich");
  assert.equal(sectionView(b, "frankreich").stages.length, 4);
});

test("Erster Abschnitt nach Tag 1: übrige Tage werden ein Abschnitt; alte Daten mit späterem Start gelten ab Tag 1", () => {
  let b = bundle();
  b = applyChanges(b, [putSection(b, { name: "Spanien", startDay: 3 }, "t")]);
  assert.deepEqual(b.trip.sections.map((s) => [s.name, s.startDay]), [["Frankreich und Spanien", 1], ["Spanien", 3]]);
  assert.equal(sectionView(b, "spanien").stages.length, 2);
  // alter Stand aus Version 1: einziger Abschnitt beginnt an Tag 3
  const legacy = { ...b, trip: { ...b.trip, sections: [{ id: "spanien", name: "Spanien", startDay: 3, countries: [] }] } };
  assert.equal(sectionOf(legacy.trip, 1)?.id, "spanien");
  assert.equal(sectionView(legacy, "spanien").stages.length, 4);
});

test("Anreise vor der Reise: Tage rücken nach hinten, Daten und IDs bleiben, Rest wird ein Abschnitt", () => {
  let b = bundle();
  const before = b.stages.map((s) => ({ id: s.id, date: s.date }));
  const fp = routeFingerprint(routePoints(b, b.stages[1]!), stageVehicle(b, b.stages[1]!), 4.4);
  b = applyChanges(b, addSection(b, { name: "Anreise", where: "before", days: 2, countries: ["DE"], restName: "Frankreich und Spanien" }, "t"));
  assert.deepEqual(b.stages.map((s) => s.day), [1, 2, 3, 4, 5, 6]);
  assert.equal(b.trip.startDate, "2028-04-29");
  assert.deepEqual(b.stages.slice(0, 2).map((s) => s.date), ["2028-04-29", "2028-04-30"]);
  // bisherige Etappen: gleiche IDs und Daten, Tag + 2
  assert.deepEqual(b.stages.slice(2).map((s) => ({ id: s.id, date: s.date })), before);
  assert.equal(new Set(b.stages.map((s) => s.id)).size, 6);
  // eingeplante Sehenswürdigkeiten rücken mit
  assert.deepEqual(b.pois.filter((p) => p.day).map((p) => p.day).sort(), [3, 6]);
  assert.deepEqual(b.trip.sections.map((s) => [s.name, s.startDay]), [["Anreise", 1], ["Frankreich und Spanien", 3]]);
  // Route der früheren Tag-2-Etappe (jetzt Tag 4) unverändert
  const st = b.stages.find((s) => s.day === 4)!;
  assert.equal(routeFingerprint(routePoints(b, st), stageVehicle(b, st), 4.4), fp);
  // neue Etappe hinten: freie ID, Datum nach der letzten
  const n = newStage(b, "t");
  assert.equal(n.day, 7);
  assert.equal(n.date, "2028-05-05");
  assert.ok(!b.stages.some((s) => s.id === n.id));
});

test("Rückreise und zweite Anreise mit vorhandenen Abschnitten", () => {
  let b = bundle();
  b = applyChanges(b, [putSection(b, { name: "Frankreich", startDay: 1 }, "t")]);
  b = applyChanges(b, [putSection(b, { name: "Spanien", startDay: 3 }, "t")]);
  // Reiseende liegt nach der letzten Etappe: vorgeschlagen wird die Lücke
  assert.equal(suggestedDays(b, "after"), 6);
  b = applyChanges(b, addSection(b, { name: "Rückreise", where: "after", days: 3 }, "t"));
  assert.deepEqual(b.trip.sections.map((s) => [s.name, s.startDay]), [["Frankreich", 1], ["Spanien", 3], ["Rückreise", 5]]);
  assert.equal(b.stages.at(-1)!.date, "2028-05-07");
  assert.equal(b.trip.endDate, "2028-05-10");
  b = applyChanges(b, addSection(b, { name: "Anreise", where: "before", days: 1 }, "t"));
  assert.deepEqual(b.trip.sections.map((s) => [s.name, s.startDay]), [["Anreise", 1], ["Frankreich", 2], ["Spanien", 4], ["Rückreise", 6]]);
  assert.equal(sectionDayText(b, "frankreich"), "Tag 2–3");
  // ersten Abschnitt löschen: seine Tage gehen an den nächsten
  b = applyChanges(b, [deleteSection(b, "anreise", "t")]);
  assert.equal(b.trip.sections[0]!.startDay, 1);
  assert.equal(sectionOf(b.trip, 1)?.id, "frankreich");
});
