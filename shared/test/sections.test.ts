import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_POI_CATEGORIES, DEFAULT_STAY_TYPES, Trip, applyChanges, dayInSection, dayInSectionText, deleteSection, handoverAt, sectionDays, newPoi, newStage, newStay, normalizeTrip,
  planPoi, putSection, routeFingerprint, routePoints, sectionDayText, sectionIssues, sectionMoves, sectionMovesText, sectionOf, sectionView,
  sectionsOf, setNight, stageProviders, stageVehicle, tripVariants, type TripBundle,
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

const fr = (b: TripBundle) => putSection(b, { name: "Frankreich", startDate: "2028-05-01", endDate: "2028-05-02", countries: ["fr"] }, "t");
const es = (b: TripBundle) => putSection(b, { name: "Spanien", startDate: "2028-05-03", endDate: "2028-05-10", countries: ["ES"], routeProviders: ["stadia"], map: "osm" }, "t");
const withSections = () => { let b = bundle(); b = applyChanges(b, fr(b)); return applyChanges(b, es(b)); };

test("Alte Reise ohne Abschnitte: kein Abschnitt, keine Hinweise, Ansicht ist die ganze Reise", () => {
  const b = bundle();
  const raw = { ...b.trip } as Record<string, unknown>;
  delete raw.sections;
  const old = { ...b, trip: raw as unknown as TripBundle["trip"] };
  assert.deepEqual(normalizeTrip(old.trip).sections, []);
  assert.equal(sectionOf(old.trip, 2), undefined);
  assert.deepEqual(sectionIssues(old.trip), []);
  assert.equal(sectionView(old, "gibt-es-nicht"), old);
  assert.deepEqual(stageProviders(old, old.stages[0]!), ["stadia", "here", "google"]);
});

test("Abschnitte nach Datum: Zuordnung, Tag im Abschnitt, Ausschnitt mit unveränderter Route", () => {
  const b = withSections();
  assert.deepEqual(sectionsOf(b.trip).map((s) => [s.id, s.startDate, s.endDate, s.startDay]), [["frankreich", "2028-05-01", "2028-05-02", 1], ["spanien", "2028-05-03", "2028-05-10", 3]]);
  assert.deepEqual(b.trip.sections[0]!.countries, ["FR"]);
  assert.equal(sectionOf(b.trip, b.stages[1]!)?.id, "frankreich");
  assert.equal(sectionOf(b.trip, 4)?.id, "spanien");
  assert.equal(sectionDayText(b, "spanien"), "Tag 3–4 · 03.05.–10.05.");
  assert.deepEqual(sectionIssues(b.trip), []);
  const d = dayInSection(b.trip, b.stages[3]!)!;
  assert.deepEqual([d.n, d.of, d.section.id], [2, 8, "spanien"]);

  const v = sectionView(b, "spanien");
  assert.deepEqual(v.stages.map((s) => s.day), [3, 4]);
  assert.equal(v.before?.day, 2);
  assert.deepEqual(v.stays.map((s) => s.name).sort(), ["Avignon", "Girona", "Valencia"]);
  assert.deepEqual(v.pois.map((p) => p.name).sort(), ["Besalú", "Ciutat de les Arts"]);
  const st = v.stages[0]!;
  assert.equal(routeFingerprint(routePoints(v, st), stageVehicle(v, st), 4.4), routeFingerprint(routePoints(b, st), stageVehicle(b, st), 4.4));
  assert.deepEqual(stageProviders(b, b.stages[3]!), ["stadia"]);
  assert.deepEqual(tripVariants(v).map((x) => x.provider), ["stadia", "stadia"]);
});

test("Prüfungen: Überlappung abgelehnt, Lücken als Hinweis, Grenze verschieben zeigt Wechsel", () => {
  let b = withSections();
  assert.throws(() => putSection(b, { name: "Katalonien", startDate: "2028-05-02", endDate: "2028-05-04" }, "t"), /„Spanien“.*mehr als einen Tag/);
  assert.throws(() => putSection(b, { name: "X", startDate: "2028-05-05", endDate: "2028-05-04" }, "t"), /vor seinem Beginn/);
  assert.throws(() => putSection(b, { name: "", startDate: "2028-05-05", endDate: "2028-05-06" }, "t"), /Namen/);
  // Frankreich verkürzen: Tag 2 liegt danach in keinem Abschnitt
  const short = applyChanges(b, putSection(b, { id: "frankreich", name: "Frankreich", startDate: "2028-05-01", endDate: "2028-05-01" }, "t"));
  assert.deepEqual(sectionIssues(short.trip).map((i) => [i.kind, i.from, i.to]), [["gap", "2028-05-02", "2028-05-02"]]);
  assert.deepEqual(sectionMovesText(sectionMoves(b, short)), ["Tag 2 wechselt von Frankreich zu kein Abschnitt"]);
  // Spanien zwei Tage früher beginnen lassen geht erst, wenn Frankreich kürzer ist
  assert.throws(() => putSection(b, { id: "spanien", name: "Spanien", startDate: "2028-05-01", endDate: "2028-05-10" }, "t"), /Frankreich/);
  const moved = applyChanges(short, putSection(short, { id: "spanien", name: "Spanien", startDate: "2028-05-02", endDate: "2028-05-10" }, "t"));
  assert.deepEqual(sectionIssues(moved.trip), []);
  // Löschen mit geplanten Etappen: Etappen bleiben, Lücke wird angezeigt
  b = applyChanges(b, deleteSection(b, "spanien", "t"));
  assert.equal(b.stages.length, 4);
  assert.deepEqual(sectionIssues(b.trip).map((i) => [i.kind, i.from, i.to]), [["gap", "2028-05-03", "2028-05-10"]]);
});

test("Anreise davor: per Datum, Tage der Reise rücken, Daten und IDs bleiben; Löschen nimmt leere Tage zurück", () => {
  const b0 = withSections();
  const before = b0.stages.map((s) => ({ id: s.id, date: s.date }));
  const fp = routeFingerprint(routePoints(b0, b0.stages[1]!), stageVehicle(b0, b0.stages[1]!), 4.4);
  let b = applyChanges(b0, putSection(b0, { name: "Anreise", startDate: "2028-04-28", endDate: "2028-04-30", countries: ["DE"] }, "t"));
  assert.equal(b.trip.startDate, "2028-04-28");
  assert.deepEqual(b.stages.map((s) => s.day), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(b.stages.slice(0, 3).map((s) => s.date), ["2028-04-28", "2028-04-29", "2028-04-30"]);
  assert.deepEqual(b.stages.slice(3).map((s) => ({ id: s.id, date: s.date })), before);
  assert.equal(new Set(b.stages.map((s) => s.id)).size, 7);
  assert.deepEqual(b.pois.filter((p) => p.day).map((p) => p.day).sort(), [4, 7]);
  assert.deepEqual(sectionsOf(b.trip).map((s) => [s.name, s.startDay]), [["Anreise", 1], ["Frankreich", 4], ["Spanien", 6]]);
  assert.deepEqual(sectionIssues(b.trip), []);
  const st = b.stages.find((s) => s.day === 5)!;
  assert.equal(routeFingerprint(routePoints(b, st), stageVehicle(b, st), 4.4), fp);
  const d = dayInSection(b.trip, st)!;
  assert.deepEqual([d.n, d.section.name], [2, "Frankreich"]);
  // neue Etappe hinten bekommt freie ID
  assert.ok(!b.stages.some((s) => s.id === newStage(b, "t").id));

  // Anreise wieder löschen: leere Tage weg, Zählung und Beginn wie vorher
  b = applyChanges(b, deleteSection(b, "anreise", "t"));
  assert.equal(b.trip.startDate, "2028-05-01");
  assert.deepEqual(b.stages.map((s) => ({ id: s.id, date: s.date, day: s.day })), before.map((x, i) => ({ ...x, day: i + 1 })));
  assert.deepEqual(b.pois.filter((p) => p.day).map((p) => p.day).sort(), [1, 4]);
});

test("Rückreise danach verlängert das Ende; erster Abschnitt allein zeigt die Lücke", () => {
  let b = withSections();
  b = applyChanges(b, putSection(b, { name: "Rückreise", startDate: "2028-05-11", endDate: "2028-05-12" }, "t"));
  assert.equal(b.trip.endDate, "2028-05-12");
  assert.deepEqual(b.stages.slice(-2).map((s) => [s.day, s.date]), [[11, "2028-05-11"], [12, "2028-05-12"]]);
  assert.deepEqual(sectionIssues(b.trip), []);

  let c = bundle();
  c = applyChanges(c, putSection(c, { name: "Anreise", startDate: "2028-04-29", endDate: "2028-04-30" }, "t"));
  assert.deepEqual(sectionIssues(c.trip).map((i) => [i.kind, i.from, i.to]), [["gap", "2028-05-01", "2028-05-10"]]);
});

test("Abschnitte aus der ersten Version (nur startDay) werden als Zeitraum gelesen", () => {
  const b = bundle();
  const one = { ...b.trip, sections: [{ id: "inseln", name: "Inseln", startDay: 3, countries: [] }] } as TripBundle["trip"];
  assert.deepEqual(sectionsOf(one).map((s) => [s.startDate, s.endDate]), [["2028-05-01", "2028-05-10"]]);
  const two = { ...b.trip, sections: [{ id: "a", name: "A", startDay: 1, countries: [] }, { id: "c", name: "C", startDay: 3, countries: [] }] } as TripBundle["trip"];
  assert.deepEqual(sectionsOf(two).map((s) => [s.id, s.startDate, s.endDate]), [["a", "2028-05-01", "2028-05-02"], ["c", "2028-05-03", "2028-05-10"]]);
  assert.equal(sectionOf(two, 4)?.id, "c");
  // Weiterarbeiten: Ändern schreibt Daten
  const nb = applyChanges({ ...b, trip: two }, putSection({ ...b, trip: two }, { id: "c", name: "C2", startDate: "2028-05-03", endDate: "2028-05-10" }, "t"));
  assert.deepEqual(nb.trip.sections.map((s) => [s.name, s.startDate, s.endDate]), [["A", "2028-05-01", "2028-05-02"], ["C2", "2028-05-03", "2028-05-10"]]);
});

test("Übergabetag: ein Tag Überlappung erlaubt, zählt zum späteren Abschnitt, mehr bleibt ein Fehler", () => {
  let b = withSections();
  // Spanien beginnt am letzten Tag von Frankreich (z. B. Grenzübertritt)
  b = applyChanges(b, putSection(b, { id: "spanien", name: "Spanien", startDate: "2028-05-02", endDate: "2028-05-10", routeProviders: ["stadia"] }, "t"));
  assert.deepEqual(sectionIssues(b.trip), []);
  assert.equal(b.stages.length, 4);
  const day2 = b.stages.find((s) => s.day === 2)!;
  assert.equal(sectionOf(b.trip, day2)?.id, "spanien");
  assert.deepEqual(Object.values(handoverAt(b.trip, day2) ?? {}).map((s) => s.id), ["frankreich", "spanien"]);
  const d = dayInSection(b.trip, day2)!;
  assert.deepEqual([d.section.id, d.n, d.of], ["spanien", 1, 9]);
  assert.equal(dayInSection(b.trip, b.stages[0]!)!.of, 1);
  assert.deepEqual(sectionsOf(b.trip).map((s) => sectionDays(b.trip, s)), [1, 9]);
  assert.equal(dayInSectionText(b.trip, day2, "frankreich"), "Übergabetag → Spanien");
  assert.equal(dayInSectionText(b.trip, day2), "Tag 1 im Abschnitt · Übergabetag von Frankreich");
  // beide Ausschnitte enthalten den Tag; Tag der Reise zählt ihn einmal
  assert.deepEqual(sectionView(b, "frankreich").stages.map((s) => s.day), [1, 2]);
  assert.deepEqual(sectionView(b, "spanien").stages.map((s) => s.day), [2, 3, 4]);
  assert.equal(sectionDayText(b, "spanien"), "Tag 2–4 · 02.05.–10.05.");
  assert.equal(stageProviders(b, day2).join(), "stadia");

  // zwei Tage Überlappung und ein Übergabetag mit einem eintägigen Abschnitt bleiben Fehler
  assert.throws(() => putSection(b, { id: "spanien", name: "Spanien", startDate: "2028-05-01", endDate: "2028-05-10" }, "t"), /mehr als einen Tag/);
  assert.throws(() => putSection(b, { name: "Fähre", startDate: "2028-05-10", endDate: "2028-05-10" }, "t"), /mindestens zwei Tagen/);
  assert.throws(() => putSection(b, { name: "Rückreise", startDate: "2028-05-09", endDate: "2028-05-12" }, "t"), /mehr als einen Tag/);
  // Rückreise mit Übergabetag am letzten Tag von Spanien: Reise wird um zwei Tage länger
  const r = applyChanges(b, putSection(b, { name: "Rückreise", startDate: "2028-05-10", endDate: "2028-05-12" }, "t"));
  assert.equal(r.trip.endDate, "2028-05-12");
  assert.deepEqual(r.stages.slice(-2).map((s) => s.date), ["2028-05-11", "2028-05-12"]);
  assert.deepEqual(sectionIssues(r.trip), []);
  // Rückreise löschen: leere Tage weg, Spanien behält seinen letzten Tag
  const back = applyChanges(r, deleteSection(r, "rueckreise", "t"));
  assert.equal(back.trip.endDate, "2028-05-10");
  assert.equal(back.stages.length, 4);

  // gespeicherte Daten mit zwei Tagen Überlappung laden weiter und zeigen den Hinweis
  const raw = { ...b.trip, sections: b.trip.sections.map((s) => (s.id === "spanien" ? { ...s, startDate: "2028-05-01" } : s)) };
  const issues = sectionIssues(normalizeTrip(raw));
  assert.deepEqual(issues.map((i) => [i.kind, i.from, i.to]), [["overlap", "2028-05-01", "2028-05-02"]]);
});
