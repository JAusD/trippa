import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  COUNTRIES, CountryNote, addTask, applyChanges, deleteTask, noteScope, normalizeTrip, noteTaskId,
  openTaskCount, setTaskStatus, tripTasks, type TripBundle,
} from "../src/index.js";

const bundle = (trip: Record<string, unknown> = {}): TripBundle => ({
  trip: normalizeTrip({
    id: "t", name: "Test", startDate: "2027-05-01", endDate: "2027-05-20", updatedAt: "", updatedBy: "",
    members: [], defaultMap: "google", poiCategories: [], stayTypes: [], ...trip,
  } as never),
  stages: [], stays: [], pois: [],
});

const schottland = [{ id: "gb", regions: ["eng", "sct"], transit: false }];

test("Aufgaben kommen aus der Landesinfo der Reiseländer", () => {
  const items = tripTasks(bundle().trip, schottland);
  const ids = items.map((i) => i.task.id);
  assert.ok(ids.includes(noteTaskId("gb-eta")), "ETA wird vorgeschlagen");
  assert.ok(items.every((i) => i.suggested), "noch nichts gespeichert");
  assert.ok(!ids.includes(noteTaskId("fr-critair")), "Frankreich ist nicht in der Reise");
  assert.equal(items[0]!.task.when, "vorher", "„vorher“ steht vor „unterwegs“");
});

test("Teilgebiete der Reise schränken Vorschläge ein", () => {
  const nurSchottland = tripTasks(bundle().trip, [{ id: "gb", regions: ["sct"], transit: false }]).map((i) => i.task.id);
  assert.ok(nurSchottland.includes(noteTaskId("gb-sct-lez")));
  assert.ok(!nurSchottland.includes(noteTaskId("gb-eng-dartford")), "Dartford liegt in England");
});

test("abhaken speichert den Vorschlag, wieder öffnen nimmt Datum und Person weg", () => {
  let b = bundle();
  const eta = tripTasks(b.trip, schottland).find((i) => i.task.id === noteTaskId("gb-eta"))!;
  b = applyChanges(b, [setTaskStatus(b, eta.task.id, "erledigt", "anna", eta.task)]);
  const saved = b.trip.tasks.find((t) => t.id === eta.task.id)!;
  assert.equal(saved.status, "erledigt");
  assert.equal(saved.doneBy, "anna");
  assert.ok(saved.doneAt);
  assert.deepEqual(saved.source, { country: "gb", noteId: "gb-eta" });
  assert.equal(b.trip.updatedBy, "anna");

  const again = tripTasks(b.trip, schottland).find((i) => i.task.id === eta.task.id)!;
  assert.equal(again.suggested, false);
  assert.equal(again.task.status, "erledigt");

  b = applyChanges(b, [setTaskStatus(b, eta.task.id, "offen", "bert")]);
  const reopened = b.trip.tasks.find((t) => t.id === eta.task.id)!;
  assert.equal(reopened.status, "offen");
  assert.equal(reopened.doneAt, undefined);
  assert.equal(reopened.doneBy, undefined);
});

test("unbekannte Aufgabe ohne Vorschlag wirft", () => {
  assert.throws(() => setTaskStatus(bundle(), "gibt-es-nicht", "erledigt", "x"));
});

test("eigene Aufgaben anlegen und löschen", () => {
  let b = bundle();
  b = applyChanges(b, [addTask(b, { text: "Gasflasche tauschen", when: "vorher" }, "anna")]);
  b = applyChanges(b, [addTask(b, { text: "Gasflasche tauschen" }, "anna")]);
  assert.equal(b.trip.tasks.length, 2);
  assert.notEqual(b.trip.tasks[0]!.id, b.trip.tasks[1]!.id, "IDs bleiben eindeutig");
  assert.throws(() => addTask(b, { text: "  " }, "anna"));

  const items = tripTasks(b.trip, []);
  assert.equal(openTaskCount(items), 2);
  assert.equal(items[0]!.task.source, undefined);

  b = applyChanges(b, [deleteTask(b, b.trip.tasks[0]!.id, "anna")]);
  assert.equal(b.trip.tasks.length, 1);
});

test("Aufgaben aus der Landesinfo lassen sich nicht löschen, nur „entfällt“", () => {
  let b = bundle();
  const eta = tripTasks(b.trip, schottland).find((i) => i.task.id === noteTaskId("gb-eta"))!;
  b = applyChanges(b, [setTaskStatus(b, eta.task.id, "entfaellt", "anna", eta.task)]);
  assert.throws(() => deleteTask(b, eta.task.id, "anna"));
  assert.equal(openTaskCount(tripTasks(b.trip, schottland)), tripTasks(bundle().trip, schottland).length - 1);
});

test("gespeicherte Aufgabe bleibt, auch wenn das Land nicht mehr in der Reise ist", () => {
  let b = bundle();
  const eta = tripTasks(b.trip, schottland).find((i) => i.task.id === noteTaskId("gb-eta"))!;
  b = applyChanges(b, [setTaskStatus(b, eta.task.id, "erledigt", "anna", eta.task)]);
  const items = tripTasks(b.trip, []);
  assert.equal(items.length, 1);
  assert.equal(items[0]!.countryName, "Vereinigtes Königreich");
});

test("alte Reise ohne Aufgabenfeld", () => {
  const b = bundle();
  delete (b.trip as { tasks?: unknown }).tasks;
  assert.doesNotThrow(() => tripTasks(b.trip, schottland));
  assert.deepEqual(normalizeTrip(b.trip).tasks, []);
  assert.doesNotThrow(() => addTask(b, { text: "Test" }, "x"));
});

test("Gültigkeitsbereich in Worten", () => {
  const n = (over: Record<string, unknown>) => CountryNote.parse({
    id: "x", topic: "verkehr", title: "T", text: "T", sources: [{ label: "Q", url: "https://example.org/" }],
    checkedAt: "2026-12-07", checkedBy: "t", ...over,
  });
  const regions = COUNTRIES.gb!.regions;
  assert.deepEqual(noteScope(n({}), regions), []);
  assert.deepEqual(noteScope(n({ region: "sct" }), regions), ["nur in Schottland"]);
  assert.deepEqual(noteScope(n({ appliesTo: { overWeightT: 3.5, dog: true, months: [11, 12] } })), ["nur über 3,5 t", "nur mit Hund", "nur Nov, Dez"]);
  assert.deepEqual(noteScope(n({ validUntil: "2027-03-31" })), ["bis 31.03.2027"]);
});

test("mitgelieferte Aufgaben-Hinweise haben Text", () => {
  const todos = Object.values(COUNTRIES).flatMap((c) => c.notes.filter((x) => x.todo));
  assert.ok(todos.length >= 5);
  for (const t of todos) assert.ok(t.todo!.text.length > 5, t.id);
});
