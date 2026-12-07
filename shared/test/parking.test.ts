import { test } from "node:test";
import assert from "node:assert/strict";
import { assessParking, durationDe, findParking, fmtDistance, parkingQuery, parseParking } from "../src/index.js";

const v = { lengthM: 7.5, heightM: 3, weightT: 4.4, lengthWithRackM: 8, dog: true };
const at = { lat: 55.609, lon: -1.71 };

test("Parkplatz bewerten: Wohnmobil-Freigabe, Höhe, Länge, Parkhaus, privat", () => {
  assert.equal(assessParking({ amenity: "parking", motorhome: "designated" }, v)?.fit, "wohnmobil");
  assert.equal(assessParking({ amenity: "parking", "capacity:motorhome": "6" }, v)?.notes[0], "6 Wohnmobil-Plätze");
  assert.equal(assessParking({ amenity: "parking" }, v)?.fit, "moeglich");
  const low = assessParking({ amenity: "parking", maxheight: "2.1" }, v)!;
  assert.equal(low.fit, "nein");
  assert.match(low.notes[0]!, /Höhe höchstens 2,1 m, Fahrzeug 3 m/);
  assert.equal(assessParking({ amenity: "parking", maxheight: "3.5" }, v)?.fit, "moeglich");
  // Länge zählt mit Träger
  assert.equal(assessParking({ amenity: "parking", maxlength: "7.8" }, v)?.fit, "nein");
  assert.equal(assessParking({ amenity: "parking", parking: "multi-storey" }, v)?.fit, "nein");
  assert.equal(assessParking({ amenity: "parking", parking: "underground", maxheight: "3.2" }, v)?.fit, "moeglich");
  assert.equal(assessParking({ amenity: "parking", motorhome: "no" }, v)?.fit, "nein");
  assert.equal(assessParking({ amenity: "parking", access: "private" }, v), undefined);
  assert.ok(assessParking({ amenity: "parking", access: "customers" }, v)?.notes.includes("nur für Kunden/Besucher"));
});

test("Antwort lesen: Mittelpunkt von Flächen, Entfernung, Sortierung nach Eignung", () => {
  const spots = parseParking([
    { type: "node", id: 1, lat: 55.6095, lon: -1.7105, tags: { amenity: "parking", name: "Nah" } },
    { type: "way", id: 2, center: { lat: 55.615, lon: -1.71 }, tags: { amenity: "parking", motorhome: "yes", fee: "yes", capacity: "40" } },
    { type: "way", id: 3, center: { lat: 55.6091, lon: -1.7101 }, tags: { amenity: "parking", maxheight: "2" } },
    { type: "way", id: 4, center: { lat: 55.6091, lon: -1.7101 }, tags: { amenity: "parking", access: "private" } },
    { type: "relation", id: 5, tags: { amenity: "parking" } },
    { type: "node", id: 6, lat: 55.6091, lon: -1.7101, tags: { amenity: "parking", capacity: "2" } },
  ], at, v);
  // sehr kleine Plätze nach den übrigen passenden
  assert.deepEqual(spots.map((s) => s.osm), ["way/2", "node/1", "node/6", "way/3"]);
  assert.ok(spots[2]!.notes.includes("sehr klein"));
  assert.equal(spots[0]!.fee, true);
  assert.equal(spots[0]!.capacity, 40);
  assert.ok(spots[1]!.distanceM > 0 && spots[1]!.distanceM < 100);
  assert.equal(spots[1]!.name, "Nah");
});

test("Teilflächen desselben Parkplatzes werden zusammengefasst", () => {
  const tags = { amenity: "parking", fee: "yes", access: "customers", capacity: "20" };
  const spots = parseParking([
    { type: "way", id: 1, center: { lat: 55.6100, lon: -1.7100 }, tags },
    { type: "way", id: 2, center: { lat: 55.6103, lon: -1.7102 }, tags },
    { type: "way", id: 3, center: { lat: 55.6200, lon: -1.7100 }, tags },
  ], at, v);
  assert.equal(spots.length, 2);
  assert.equal(spots[0]!.capacity, 40);
});

test("Abfrage: nur Koordinaten und Umkreis, Serverwechsel bei Überlastung", async () => {
  assert.equal(parkingQuery(55.609, -1.71, 1500), "[out:json][timeout:25];nwr(around:1500,55.609000,-1.710000)[amenity=parking];out center tags 80;");
  const calls: string[] = [];
  const fetch = async (url: string) => {
    calls.push(url);
    if (url === "a") return { ok: false, status: 504, json: async () => ({}), text: async () => "" };
    return { ok: true, status: 200, json: async () => ({}), text: async () => JSON.stringify({ elements: [{ type: "node", id: 9, lat: 55.61, lon: -1.71, tags: { amenity: "parking" } }] }) };
  };
  const spots = await findParking({ ...at, vehicle: v, fetch, urls: ["a", "b"] });
  assert.deepEqual(calls, ["a", "b"]);
  assert.equal(spots.length, 1);
  await assert.rejects(findParking({ ...at, vehicle: v, fetch, urls: ["a"] }), /OpenStreetMap-Abfrage gerade nicht möglich/);
});

test("Parkdauer auf Deutsch", () => {
  assert.equal(durationDe("3 hours"), "3 Std.");
  assert.equal(durationDe("30 minutes"), "30 Min.");
  assert.equal(durationDe("1 day"), "1 Tag");
});

test("Entfernung kurz formatiert", () => {
  assert.equal(fmtDistance(347), "350 m");
  assert.equal(fmtDistance(1240), "1,2 km");
});
