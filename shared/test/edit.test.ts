import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_POI_CATEGORIES, DEFAULT_STAY_TYPES, Trip, applyChanges, newPoi, newStage, newStay, planPoi, remove, setNight,
  type TripBundle,
} from "../src/index.js";

function bundle(): TripBundle {
  const trip = Trip.parse({
    id: "t", name: "Test", startDate: "2027-05-16", endDate: "2027-05-30",
    vehicle: { lengthM: 7.5, heightM: 3, weightT: 4.4, dog: true },
    poiCategories: DEFAULT_POI_CATEGORIES, stayTypes: DEFAULT_STAY_TYPES, updatedAt: "x", updatedBy: "x",
  });
  let b: TripBundle = { trip, stages: [], stays: [], pois: [] };
  b = applyChanges(b, [{ op: "put", kind: "stages", item: newStage(b, "test") }]);
  b = applyChanges(b, [{ op: "put", kind: "stages", item: newStage(b, "test") }]);
  return b;
}

test("newStage zählt Tage und Datum hoch", () => {
  const b = bundle();
  assert.deepEqual(b.stages.map((s) => [s.id, s.date]), [["tag-01", "2027-05-16"], ["tag-02", "2027-05-17"]]);
});

test("planPoi verschiebt eine Sehenswürdigkeit zwischen Etappen", () => {
  let b = bundle();
  const p = newPoi(b, { name: "Glen Coe", lat: 56.6, lon: -5.0, categories: ["Natur"], priority: "Must" }, "anna");
  b = applyChanges(b, [{ op: "put", kind: "pois", item: p }]);
  b = applyChanges(b, planPoi(b, p.id, 1, "anna"));
  assert.deepEqual(b.stages[0]!.poiIds, ["glen-coe"]);
  assert.equal(b.pois[0]!.day, 1);
  b = applyChanges(b, planPoi(b, p.id, 2, "anna"));
  assert.deepEqual(b.stages.map((s) => s.poiIds), [[], ["glen-coe"]]);
  b = applyChanges(b, planPoi(b, p.id, null, "anna"));
  assert.deepEqual(b.stages.map((s) => s.poiIds), [[], []]);
  assert.equal(b.pois[0]!.day, undefined);
});

test("setNight und remove halten Verweise sauber", () => {
  let b = bundle();
  const s = newStay(b, { name: "Platz", lat: 56, lon: -4, type: "Stellplatz", source: { kind: "park4night", id: "123" } }, "anna");
  assert.equal(s.id, "p4n-123");
  b = applyChanges(b, [{ op: "put", kind: "stays", item: s }]);
  assert.throws(() => newStay(b, { name: "Doppelt", lat: 56, lon: -4, type: "Stellplatz", source: { kind: "park4night", id: "123" } }, "anna"));
  b = applyChanges(b, setNight(b, 2, s.id, "anna"));
  assert.equal(b.stages[1]!.stayId, "p4n-123");
  const ch = remove(b, "stays", s.id, "anna");
  b = applyChanges(b, ch);
  assert.equal(b.stays.length, 0);
  assert.equal(b.stages[1]!.stayId, undefined);
});
