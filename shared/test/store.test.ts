import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_POI_CATEGORIES, DEFAULT_STAY_TYPES, FileStore, Poi, Trip, applyPatch, slugify, toKml } from "../src/index.js";

const trip = Trip.parse({
  id: "t", name: "Test", startDate: "2027-05-16", endDate: "2027-05-30",
  vehicle: { lengthM: 7.5, heightM: 3, weightT: 4.4, dog: true },
  poiCategories: DEFAULT_POI_CATEGORIES, stayTypes: DEFAULT_STAY_TYPES, updatedAt: "x", updatedBy: "x",
});
const poi = Poi.parse({ id: "a", name: "A & B", lat: 56, lon: -4, categories: ["Natur"], priority: "Must", updatedAt: "x", updatedBy: "x" });

test("FileStore speichert, liest und löscht", async () => {
  const s = new FileStore(mkdtempSync(join(tmpdir(), "rp-")));
  await s.putTrip(trip);
  await s.putItem("t", "pois", poi);
  assert.equal((await s.listTrips()).length, 1);
  assert.equal((await s.getTrip("t"))!.pois[0]!.name, "A & B");
  assert.equal(await s.deleteItem("t", "pois", "a"), true);
  assert.equal((await s.getTrip("t"))!.pois.length, 0);
});

test("applyPatch prüft, sperrt id und entfernt mit null", () => {
  const p = applyPatch("pois", { ...poi, note: "alt" }, { id: "neu", note: null, priority: "Could" }, "anna");
  assert.equal(p.id, "a");
  assert.equal(p.note, undefined);
  assert.equal(p.priority, "Could");
  assert.equal(p.updatedBy, "anna");
  assert.throws(() => applyPatch("pois", poi, { priority: "Vielleicht" }, "x"));
});

test("slugify und KML", () => {
  assert.equal(slugify("Rannoch Moor / Buachaille Etive Mòr"), "rannoch-moor-buachaille-etive-mor");
  assert.equal(slugify("Fähre Hull"), "faehre-hull");
  const kml = toKml({ trip, stages: [], stays: [], pois: [poi] });
  assert.match(kml, /A &amp; B/);
  assert.match(kml, /-4,56,0/);
});
