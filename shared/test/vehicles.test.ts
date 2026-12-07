import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_POI_CATEGORIES, DEFAULT_STAY_TYPES, FileStore, Trip, applyChanges, computeRoute, defaultVehicle, deleteVehicle, encodePolyline,
  googleModifiers, hereAvoid, isStale, newStage, newStay, newTrip, normalizeBundle, normalizeTrip, patchTrip, putVehicle,
  routeFingerprint, routePoints, setNight, setStageVehicle, stageVehicle, storeRoute, tripVariants, valhallaPrefs,
  type TripBundle,
} from "../src/index.js";

const OLD_VEHICLE = { lengthM: 7.5, heightM: 3, weightT: 4.4, lengthWithRackM: 8, dog: true };

/** Reise im alten Format: nur `vehicle`, keine Profile. */
function oldBundle(): TripBundle {
  const trip = Trip.parse({
    id: "alt", name: "Alt", startDate: "2027-05-16", endDate: "2027-05-30", vehicle: OLD_VEHICLE,
    poiCategories: DEFAULT_POI_CATEGORIES, stayTypes: DEFAULT_STAY_TYPES, updatedAt: "x", updatedBy: "x",
  });
  let b: TripBundle = { trip, stages: [], stays: [], pois: [] };
  b = applyChanges(b, [{ op: "put", kind: "stages", item: newStage(b, "t") }]);
  b = applyChanges(b, [{ op: "put", kind: "stages", item: newStage(b, "t") }]);
  const a = newStay(b, { name: "Fort William", lat: 56.82, lon: -5.1, type: "Campingplatz" }, "t");
  const c = newStay(b, { name: "Oban", lat: 56.41, lon: -5.47, type: "Campingplatz" }, "t");
  b = applyChanges(b, [{ op: "put", kind: "stays", item: a }, { op: "put", kind: "stays", item: c }]);
  b = applyChanges(b, setNight(b, 1, a.id, "t"));
  return applyChanges(b, setNight(b, 2, c.id, "t"));
}

const fakeStadia = (sent: any[]) => async (_u: string, i?: { body?: string }) => {
  sent.push(JSON.parse(i!.body!));
  const shape = encodePolyline([[56.82, -5.1], [56.41, -5.47]], 6);
  return { ok: true, status: 200, text: async () => "", json: async () => ({ trip: { legs: [{ shape, summary: { length: 70, time: 4800 } }], summary: { length: 70, time: 4800 } } }) };
};

test("Alte Reise ohne Profile: Profil „standard“ aus vehicle, Routen bleiben aktuell", async () => {
  const b = oldBundle();
  const t = normalizeTrip(b.trip);
  assert.equal(t.vehicles.length, 1);
  assert.equal(t.vehicles[0]!.id, "standard");
  assert.equal(t.defaultVehicleId, "standard");
  assert.deepEqual(t.vehicles[0]!.prefs, { highways: "normal", unpaved: "normal", avoidTolls: false, avoidFerries: false });
  assert.equal(stageVehicle(b, b.stages[1]!).weightT, 4.4);

  // Fingerabdruck wie vor den Profilen: altes Fahrzeug ohne Wünsche = Standardprofil
  const pts = routePoints(b, b.stages[1]!);
  assert.equal(routeFingerprint(pts, OLD_VEHICLE, 4.4), routeFingerprint(pts, defaultVehicle(b.trip), 4.4));

  const r = await computeRoute({ provider: "stadia", points: pts, vehicle: OLD_VEHICLE, weightT: 4.4, keys: {}, fetch: fakeStadia([]) });
  const b2 = applyChanges(b, [storeRoute(b, 2, r, "t")]);
  assert.equal(isStale(b2, b2.stages[1]!, b2.stages[1]!.routes[0]!), false);

  // ganz alte Daten: Reise ohne vehicle und ohne Listen stürzt nicht ab
  const bare = normalizeBundle({ trip: { id: "x", name: "X", startDate: "2027-01-01", endDate: "2027-01-02" } as any, stages: [{ id: "tag-01", day: 1, title: "T" } as any], stays: undefined as any, pois: undefined as any });
  assert.equal(defaultVehicle(bare.trip).weightT, 4.4);
  assert.equal(bare.trip.poiCategories.length, 0);
  assert.equal(stageVehicle(bare, bare.stages[0]!).id, "standard");
});

test("Profile: anlegen, Etappe zuordnen, Routing mit Maßen und Wünschen", async () => {
  let b = oldBundle();
  b = applyChanges(b, [putVehicle(b, { name: "4x4 klein", lengthM: 5.9, heightM: 2.8, weightT: 3.5, dog: false, prefs: { highways: "normal", unpaved: "nutzen", avoidTolls: false, avoidFerries: true } }, "t")]);
  assert.deepEqual(b.trip.vehicles.map((v) => v.id), ["standard", "4x4-klein"]);
  assert.equal(b.trip.vehicle?.weightT, 4.4, "vehicle spiegelt weiter das Standardprofil");

  b = applyChanges(b, setStageVehicle(b, 2, "4x4-klein", "t"));
  const st = b.stages[1]!;
  assert.equal(st.vehicleId, "4x4-klein");
  assert.equal(stageVehicle(b, st).heightM, 2.8);
  assert.equal(stageVehicle(b, b.stages[0]!).id, "standard");

  // Varianten der Reise: 4,4 t und 3,5 t (Leichtgewicht des Wohnmobils, zugleich Gesamtgewicht des 4x4)
  const stadia = tripVariants(b).filter((v) => v.provider === "stadia");
  assert.deepEqual(stadia.map((v) => [v.weightT, v.light]), [[4.4, false], [3.5, true]]);

  const sent: any[] = [];
  const r = await computeRoute({ provider: "stadia", points: routePoints(b, st), vehicle: stageVehicle(b, st), weightT: 3.5, keys: {}, fetch: fakeStadia(sent) });
  assert.deepEqual(sent[0].costing_options.truck, { height: 2.8, length: 5.9, weight: 3.5, hgv_no_access_penalty: 0, use_tracks: 1, use_ferry: 0 });
  b = applyChanges(b, [storeRoute(b, 2, r, "t")]);
  assert.equal(b.stages[1]!.km, 70, "Gesamtgewicht des Profils übernimmt km");
  assert.equal(isStale(b, b.stages[1]!, b.stages[1]!.routes[0]!), false);

  // Wunsch ändern: Route veraltet
  const v = b.trip.vehicles[1]!;
  const b3 = applyChanges(b, [putVehicle(b, { ...v, prefs: { ...v.prefs, highways: "bevorzugen" } }, "t")]);
  assert.equal(isStale(b3, b3.stages[1]!, b3.stages[1]!.routes[0]!), true);

  // Profil löschen: Etappe fällt auf den Standard zurück
  const ch = deleteVehicle(b, "4x4-klein", "t");
  const b4 = applyChanges(b, ch);
  assert.equal(b4.stages[1]!.vehicleId, undefined);
  assert.equal(b4.trip.vehicles.length, 1);
  assert.throws(() => deleteVehicle(b4, "standard", "t"), /letzte/);
  assert.throws(() => setStageVehicle(b4, 1, "gibtsnicht", "t"), /nicht gefunden/);
});

test("Routing-Wünsche je Anbieter", () => {
  assert.deepEqual(valhallaPrefs(undefined), {});
  assert.deepEqual(valhallaPrefs({ highways: "bevorzugen", unpaved: "meiden", avoidTolls: true }), { use_highways: 1, exclude_unpaved: true, use_tolls: 0 });
  assert.deepEqual(hereAvoid({ highways: "meiden", unpaved: "meiden", avoidTolls: true, avoidFerries: true }), ["controlledAccessHighway", "dirtRoad", "tollRoad", "ferry"]);
  assert.deepEqual(hereAvoid({ highways: "bevorzugen", unpaved: "nutzen" }), []);
  assert.equal(googleModifiers({ highways: "bevorzugen" }), undefined);
  assert.deepEqual(googleModifiers({ highways: "meiden", avoidFerries: true }), { avoidHighways: true, avoidFerries: true });
});

test("HERE: avoid[features] aus dem Profil", async () => {
  let url = "";
  const fake = async (u: string) => { url = u; return { ok: true, status: 200, text: async () => "", json: async () => ({ routes: [{ sections: [{ polyline: "BFoz5xJ67i1B1B7PzIhaxL7Y", summary: { length: 1000, duration: 60 } }] }] }) }; };
  await computeRoute({ provider: "here", points: [{ lat: 1, lon: 1, label: "a" }, { lat: 2, lon: 2, label: "b" }], vehicle: { ...OLD_VEHICLE, prefs: { avoidTolls: true } }, weightT: 4.4, keys: { here: "k" }, fetch: fake });
  assert.equal(new URL(url).searchParams.get("avoid[features]"), "tollRoad");
});

test("Reisen: neu mit Vorlage, umbenennen, löschen im FileStore", async () => {
  let b = oldBundle();
  b = applyChanges(b, [putVehicle(b, { name: "WoMo groß", lengthM: 7.5, heightM: 3, weightT: 4.4, dog: true, prefs: { highways: "bevorzugen", unpaved: "meiden", avoidTolls: false, avoidFerries: false } }, "t", true)]);
  assert.equal(defaultVehicle(b.trip).id, "womo-gross");

  const t = newTrip({ name: "Norwegen 2028", startDate: "2028-06-01", endDate: "2028-06-20" }, [b.trip], "a@b.de", b.trip);
  assert.equal(t.id, "norwegen-2028");
  assert.deepEqual(t.vehicles.map((v) => v.id), ["standard", "womo-gross"]);
  assert.equal(t.defaultVehicleId, "womo-gross");
  assert.ok(t.members.includes("a@b.de"));
  assert.throws(() => newTrip({ name: "X", startDate: "2028-06-02", endDate: "2028-06-01" }, [], "t"), /Ende/);
  const plain = newTrip({ name: "Leer", startDate: "2028-06-01", endDate: "2028-06-02" }, [], "app");
  assert.equal(defaultVehicle(plain).weightT, 4.4);
  assert.equal(plain.poiCategories.length, DEFAULT_POI_CATEGORIES.length);

  const store = new FileStore(mkdtempSync(join(tmpdir(), "rp-veh-")));
  await store.putTrip(b.trip);
  for (const s of b.stages) await store.putItem("alt", "stages", s);
  await store.putTrip(t);
  const renamed = patchTrip(b, { name: "Alt umbenannt" }, "t");
  assert.equal(renamed.op, "trip");
  if (renamed.op === "trip") await store.putTrip(renamed.trip);
  assert.deepEqual((await store.listTrips()).map((x) => x.name), ["Alt umbenannt", "Norwegen 2028"]);
  assert.equal((await store.getTrip("alt"))!.stages.length, 2, "Umbenennen behält die Etappen");
  assert.equal(await store.deleteTrip("alt"), true);
  assert.equal(await store.deleteTrip("alt"), false);
  assert.deepEqual((await store.listTrips()).map((x) => x.id), ["norwegen-2028"]);
});
