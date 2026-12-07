import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  COUNTRIES, EUROPE, applyChanges, countryFor, countryName, countryResearchAsk, dropCountryRequest, normalizeTrip,
  noteTaskId, requestCountryResearch, researchState, saveCountryInfo, tripTasks, type TripBundle,
} from "../src/index.js";

const bundle = (): TripBundle => ({
  trip: normalizeTrip({
    id: "t", name: "Test", startDate: "2027-05-01", endDate: "2027-05-20", updatedAt: "", updatedBy: "",
    members: [], defaultMap: "google", poiCategories: [], stayTypes: [],
  } as never),
  stages: [], stays: [], pois: [],
});
const src = [{ label: "Q", url: "https://example.org/" }];
const note = (id: string, over: Record<string, unknown> = {}) => ({ id, topic: "verkehr", title: id, text: "Text", sources: src, checkedAt: "2026-12-07", checkedBy: "claude-recherche", verified: "web", ...over });

test("alte Reise ohne Recherchefelder", () => {
  const b = bundle();
  delete (b.trip as Record<string, unknown>).countryInfo;
  delete (b.trip as Record<string, unknown>).countryRequests;
  const t = normalizeTrip(b.trip);
  assert.deepEqual(t.countryInfo, []);
  assert.deepEqual(t.countryRequests, []);
  assert.equal(countryFor("it", b.trip), undefined);
  assert.equal(countryFor("gb", b.trip), COUNTRIES.gb);
  assert.deepEqual(researchState(t, [{ id: "it", regions: [], transit: false }]).map((r) => r.state), ["fehlt"]);
});

test("Europa und Ländernamen", () => {
  assert.ok(EUROPE.length >= 45);
  for (const id of ["de", "it", "no", "gb", "fr"]) assert.ok(EUROPE.includes(id), id);
  assert.equal(countryName("it"), "Italien");
  assert.equal(countryName("gb"), "Vereinigtes Königreich");
  assert.equal(countryName("xk"), "Kosovo");
});

test("Recherche speichern, mit Mitgeliefertem zusammenführen, Aufgaben daraus", () => {
  let b = bundle();
  b = applyChanges(b, [requestCountryResearch(b, "IT", " ZTL? ", "x")]);
  assert.deepEqual(b.trip.countryRequests.map((r) => [r.country, r.note]), [["it", "ZTL?"]]);
  assert.equal(researchState(b.trip, [{ id: "it", regions: [], transit: false }])[0]!.state, "angefragt");
  b = applyChanges(b, [saveCountryInfo(b, { id: "it", name: "Italien", notes: [note("it-ztl", { todo: { text: "ZTL prüfen", when: "vorher" } })] }, "claude")]);
  assert.deepEqual(b.trip.countryRequests, [], "Auftrag erledigt");
  assert.equal(b.trip.updatedBy, "claude");
  assert.equal(countryFor("it", b.trip)!.notes.length, 1);
  const ids = tripTasks(b.trip, [{ id: "it", regions: [], transit: false }]).map((i) => i.task.id);
  assert.ok(ids.includes(noteTaskId("it-ztl")));

  // Mitgeliefertes Land: neue Hinweise kommen dazu, gleiche ID mit neuerem Stand ersetzt
  b = applyChanges(b, [saveCountryInfo(b, { id: "gb", name: "Vereinigtes Königreich", notes: [
    note("gb-neu"), note("gb-eta", { topic: "einreise", title: "ETA neu", checkedAt: "2027-01-10" }),
  ] }, "claude")]);
  const gb = countryFor("gb", b.trip)!;
  assert.ok(gb.notes.some((n) => n.id === "gb-neu"));
  assert.equal(gb.notes.find((n) => n.id === "gb-eta")!.title, "ETA neu");
  assert.equal(gb.notes.length, COUNTRIES.gb!.notes.length + 1);
  assert.equal(gb.regions.length, COUNTRIES.gb!.regions.length, "Teilgebiete bleiben");
});

test("ungültige Recherche wird abgelehnt", () => {
  const b = bundle();
  assert.throws(() => saveCountryInfo(b, { id: "it", name: "Italien", notes: [note("a", { sources: [] })] }, "c"), /Quelle/);
  assert.throws(() => saveCountryInfo(b, { id: "it", name: "Italien", notes: [note("a"), note("a")] }, "c"), /doppelt/);
  assert.throws(() => saveCountryInfo(b, { id: "it", name: "Italien", notes: [] }, "c"), /mindestens einen/);
  assert.throws(() => saveCountryInfo(b, { id: "ITA", name: "Italien", notes: [note("a")] }, "c"));
});

test("Auftrag zurückziehen und Text zum Kopieren", () => {
  let b = bundle();
  b = applyChanges(b, [requestCountryResearch(b, "no", undefined, "x")]);
  b = applyChanges(b, [dropCountryRequest(b, "no", "x")]);
  assert.deepEqual(b.trip.countryRequests, []);
  const ask = countryResearchAsk("schottland-2027", ["it"]);
  assert.match(ask, /list_country_research/);
  assert.match(ask, /save_country_info/);
  assert.match(ask, /IT/);
});
