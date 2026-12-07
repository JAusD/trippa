import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  COUNTRIES, CountryNote, applyChanges, deletePet, noteMatches, noteScope, normalizeTrip, noteTaskId, petHits,
  putPet, tripNoteFilter, tripPets, tripTasks, type TripBundle,
} from "../src/index.js";

const bundle = (trip: Record<string, unknown> = {}): TripBundle => ({
  trip: normalizeTrip({
    id: "t", name: "Test", startDate: "2027-05-01", endDate: "2027-05-20", updatedAt: "", updatedBy: "",
    members: [], defaultMap: "google", poiCategories: [], stayTypes: [], ...trip,
  } as never),
  stages: [], stays: [], pois: [],
});
const gb = (id: string) => COUNTRIES.gb!.notes.find((n) => n.id === id)!;
const fr = (id: string) => COUNTRIES.fr!.notes.find((n) => n.id === id)!;

test("alte Reise: Hund am Fahrzeug gilt als Haustier ohne Rasse", () => {
  const b = bundle();
  delete (b.trip as { pets?: unknown }).pets;
  assert.deepEqual(normalizeTrip(b.trip).pets, []);
  const pets = tripPets(b.trip);
  assert.equal(pets.length, 1);
  assert.equal(pets[0]!.species, "hund");
  assert.equal(pets[0]!.implicit, true);
  const ohneHund = bundle({ vehicle: { lengthM: 6, heightM: 2.8, weightT: 3.5, dog: false } });
  assert.deepEqual(tripPets(ohneHund.trip), []);
});

test("Haustier anlegen, ändern, löschen; Fahrzeuge folgen beim Hund", () => {
  let b = bundle({ vehicle: { lengthM: 6, heightM: 2.8, weightT: 3.5, dog: false } });
  b = applyChanges(b, [putPet(b, { species: "hund", name: "Bello", breed: " Labrador-Mix ", weightKg: 28 }, "x")]);
  assert.equal(b.trip.pets.length, 1);
  assert.equal(b.trip.pets[0]!.id, "bello");
  assert.equal(b.trip.pets[0]!.breed, "Labrador-Mix");
  assert.ok(b.trip.vehicles.every((v) => v.dog), "Fahrzeuge zeigen „mit Hund“");
  assert.equal(b.trip.vehicle?.dog, true, "Altfeld für ältere Versionen");
  assert.equal(b.trip.updatedBy, "x");
  b = applyChanges(b, [putPet(b, { id: "bello", species: "hund", name: "Bello", weightKg: 30 }, "x")]);
  assert.equal(b.trip.pets[0]!.weightKg, 30);
  assert.equal(b.trip.pets[0]!.breed, undefined);
  b = applyChanges(b, [putPet(b, { species: "katze", name: "Mimi" }, "x")]);
  b = applyChanges(b, [deletePet(b, "bello", "x")]);
  assert.deepEqual(b.trip.pets.map((p) => p.name), ["Mimi"]);
  assert.ok(b.trip.vehicles.every((v) => !v.dog), "nur noch Katze");
  assert.throws(() => putPet(b, { species: "hund", name: " " }, "x"), /Namen/);
  assert.throws(() => deletePet(b, "gibtsnicht", "x"), /nicht gefunden/);
});

test("Filter nach Tierart und Gewicht", () => {
  const n = (appliesTo: Record<string, unknown>) => CountryNote.parse({
    id: "x", topic: "haustiere", title: "T", text: "T", appliesTo,
    sources: [{ label: "Q", url: "https://example.org/" }], checkedAt: "2026-12-07", checkedBy: "t",
  });
  const katze = { pets: [{ species: "katze" as const, name: "Mimi" }] };
  const hund = { pets: [{ species: "hund" as const, name: "Bello", weightKg: 8 }] };
  assert.equal(noteMatches(n({ dog: true }), katze), false, "Hundehinweis passt nicht zur Katze");
  assert.equal(noteMatches(n({ dog: true }), hund), true);
  assert.equal(noteMatches(n({ species: ["hund", "katze"] }), katze), true);
  assert.equal(noteMatches(n({ species: ["katze"] }), hund), false);
  assert.equal(noteMatches(n({ species: ["hund"] }), { pets: [] }), false, "ohne Tiere kein Tierhinweis");
  assert.equal(noteMatches(n({ petOverKg: 20 }), hund), false, "kleiner Hund");
  assert.equal(noteMatches(n({ petOverKg: 20 }), { pets: [{ species: "hund", name: "X" }] }), true, "Gewicht unbekannt zählt mit");
  assert.equal(noteMatches(n({ dog: true }), { dog: true }), true, "alter Filter ohne Tiere");
  assert.deepEqual(noteScope(n({ species: ["hund", "katze"], petOverKg: 20 })), ["nur mit Hund oder Katze", "nur Tiere über 20 kg"]);
  assert.deepEqual(noteScope(n({ dog: true })), ["nur mit Hund"]);
});

test("Rasse markiert betroffene Tiere", () => {
  const banned = gb("gb-hund-verbotene-typen");
  const pets = [
    { species: "hund" as const, name: "Rex", breed: "American XL Bully" },
    { species: "hund" as const, name: "Bello", breed: "Labrador" },
    { species: "katze" as const, name: "Bully", breed: "Bully" },
  ];
  assert.deepEqual(petHits(banned, pets).map((p) => p.name), ["Rex"], "Katze zählt beim Hundehinweis nicht");
  assert.deepEqual(petHits(fr("fr-hund-kategorie"), [{ species: "hund", name: "Rocky", breed: "Rottweiler-Mischling" }]).map((p) => p.name), ["Rocky"]);
  assert.deepEqual(petHits(gb("gb-eta"), pets), [], "Hinweis ohne Rassen");
});

test("Aufgaben: Bandwurm nur mit Hund, EU-Regeln nur einmal", () => {
  const f = (trip: TripBundle["trip"]) => tripTasks(trip, [
    { id: "gb", regions: ["sct"], transit: false }, { id: "fr", regions: [], transit: true }, { id: "be", regions: [], transit: true },
  ], tripNoteFilter(trip)).map((i) => i.task.id);
  const ohne = bundle({ vehicle: { lengthM: 6, heightM: 2.8, weightT: 3.5, dog: false } });
  assert.ok(!f(ohne.trip).includes(noteTaskId("gb-hund-bandwurm")));
  assert.ok(!f(ohne.trip).includes(noteTaskId("eu-heimtier")));
  let b = applyChanges(ohne, [putPet(ohne, { species: "katze", name: "Mimi" }, "x")]);
  assert.ok(!f(b.trip).includes(noteTaskId("gb-hund-bandwurm")), "Katzen brauchen keine Bandwurmbehandlung");
  assert.ok(f(b.trip).includes(noteTaskId("gb-haustier-einreise")));
  assert.ok(f(b.trip).includes(noteTaskId("gb-sct-calmac-tiere")));
  b = applyChanges(b, [putPet(b, { species: "hund", name: "Bello" }, "x")]);
  const ids = f(b.trip);
  assert.ok(ids.includes(noteTaskId("gb-hund-bandwurm")));
  assert.equal(ids.filter((x) => x === noteTaskId("eu-heimtier")).length, 1);
  assert.ok(f(bundle().trip).includes(noteTaskId("gb-hund-bandwurm")), "alte Reise mit Hund am Fahrzeug");
});

test("Wohnmobil-Kapitel: Strom, Gas, Wasser je Land", () => {
  for (const id of ["gb", "fr", "nl", "be"]) {
    const topics = COUNTRIES[id]!.notes.filter((n) => n.topic === "wohnmobil").map((n) => n.id);
    for (const k of ["strom", "gas"]) assert.ok(topics.includes(`${id}-${k}`), `${id}-${k}`);
    assert.ok(topics.some((t) => t.endsWith("wasser")), `${id} Wasser`);
  }
});
