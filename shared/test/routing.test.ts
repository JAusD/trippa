import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_POI_CATEGORIES, DEFAULT_STAY_TYPES, Trip, applyChanges, computeRoute, decodeFlexiblePolyline, decodePolyline,
  encodePolyline, fromStageRoute, isStale, newPoi, newStage, newStay, planPoi, routePoints, routeVariants, setNight, storeRoute,
  type TripBundle,
} from "../src/index.js";

function bundle(): TripBundle {
  const trip = Trip.parse({
    id: "t", name: "Test", startDate: "2027-05-16", endDate: "2027-05-30",
    vehicle: { lengthM: 7.5, heightM: 3, weightT: 4.4, lengthWithRackM: 8, dog: true },
    poiCategories: DEFAULT_POI_CATEGORIES, stayTypes: DEFAULT_STAY_TYPES, updatedAt: "x", updatedBy: "x",
  });
  let b: TripBundle = { trip, stages: [], stays: [], pois: [] };
  b = applyChanges(b, [{ op: "put", kind: "stages", item: newStage(b, "t") }]);
  b = applyChanges(b, [{ op: "put", kind: "stages", item: newStage(b, "t") }]);
  const a = newStay(b, { name: "Fort William", lat: 56.82, lon: -5.1, type: "Campingplatz" }, "t");
  b = applyChanges(b, [{ op: "put", kind: "stays", item: a }]);
  const c = newStay(b, { name: "Oban", lat: 56.41, lon: -5.47, type: "Campingplatz" }, "t");
  b = applyChanges(b, [{ op: "put", kind: "stays", item: c }]);
  b = applyChanges(b, setNight(b, 1, a.id, "t"));
  b = applyChanges(b, setNight(b, 2, c.id, "t"));
  const p = newPoi(b, { name: "Glen Coe", lat: 56.67, lon: -5.0, categories: ["Natur"], priority: "Must" }, "t");
  b = applyChanges(b, [{ op: "put", kind: "pois", item: p }]);
  return applyChanges(b, planPoi(b, p.id, 2, "t"));
}

test("Polylines: Google (Beispiel aus der Doku) und Rückweg", () => {
  const c = decodePolyline("_p~iF~ps|U_ulLnnqC_mqNvxq`@");
  assert.deepEqual(c, [[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]]);
  assert.equal(encodePolyline(c), "_p~iF~ps|U_ulLnnqC_mqNvxq`@");
});

test("Polylines: HERE Flexible Polyline (Beispiel aus der Doku)", () => {
  assert.deepEqual(decodeFlexiblePolyline("BFoz5xJ67i1B1B7PzIhaxL7Y"),
    [[50.10228, 8.69821], [50.10201, 8.69567], [50.10063, 8.6915], [50.09878, 8.68752]]);
});

test("Routenpunkte: Nachtplatz Vortag → Sehenswürdigkeiten → eigener Nachtplatz", () => {
  const b = bundle();
  assert.deepEqual(routePoints(b, b.stages[1]!).map((p) => p.label), ["Fort William", "Glen Coe", "Oban"]);
  assert.deepEqual(routeVariants(b.trip.vehicle).map((v) => `${v.provider}-${v.weightT}`), ["stadia-4.4", "stadia-3.5", "here-4.4", "here-3.5", "google-0"]);
});

test("Stadia: Anfrage mit Maßen, Antwort wird gespeichert, HERE nicht", async () => {
  let b = bundle();
  const st = b.stages[1]!;
  let sent: any;
  const shape = encodePolyline([[56.82, -5.1], [56.67, -5.0]], 6);
  const shape2 = encodePolyline([[56.67, -5.0], [56.41, -5.47]], 6);
  const fake = async (_u: string, i?: { body?: string }) => {
    sent = JSON.parse(i!.body!);
    return { ok: true, status: 200, text: async () => "", json: async () => ({ trip: { legs: [{ shape, summary: { length: 30.04, time: 2400 } }, { shape: shape2, summary: { length: 68.4, time: 5130 } }], summary: { length: 98.44, time: 7530 } } }) };
  };
  const r = await computeRoute({ provider: "stadia", points: routePoints(b, st), vehicle: b.trip.vehicle, weightT: 4.4, keys: {}, fetch: fake });
  assert.equal(sent.costing, "truck");
  assert.deepEqual(sent.costing_options.truck, { height: 3, length: 8, weight: 4.4, hgv_no_access_penalty: 1800 });
  assert.equal(r.coords.length, 3);
  assert.equal(r.km, 98.4);
  assert.equal(r.minutes, 126);
  assert.deepEqual(r.legs, [{ km: 30, minutes: 40 }, { km: 68.4, minutes: 86 }]);

  b = applyChanges(b, [storeRoute(b, 2, r, "t")]);
  const saved = b.stages[1]!;
  assert.equal(saved.km, 98);
  assert.equal(saved.driveTime, "2:06");
  assert.equal(saved.routes.length, 1);
  assert.deepEqual(fromStageRoute(saved.routes[0]!).coords, r.coords);
  assert.deepEqual(saved.routes[0]!.legs, r.legs);
  assert.equal(isStale(b, saved, saved.routes[0]!), false);

  // Ziel ändern: Route veraltet
  const moved = applyChanges(b, setNight(b, 2, null, "t"));
  assert.equal(isStale(moved, moved.stages[1]!, saved.routes[0]!), true);

  assert.throws(() => storeRoute(b, 2, { ...r, provider: "here" }, "t"), /nicht dauerhaft/);
});

test("HERE: 3,5 t als Auto mit Maßen, 4,4 t als Lkw", async () => {
  const b = bundle();
  const urls: string[] = [];
  const poly = "BFoz5xJ67i1B1B7PzIhaxL7Y";
  const fake = async (u: string) => {
    urls.push(u);
    return { ok: true, status: 200, text: async () => "", json: async () => ({ routes: [{ sections: [{ polyline: poly, summary: { length: 50000, duration: 3600 }, notices: [{ title: "Hinweis" }] }] }] }) };
  };
  const pts = routePoints(b, b.stages[1]!);
  const light = await computeRoute({ provider: "here", points: pts, vehicle: b.trip.vehicle, weightT: 3.5, keys: { here: "k" }, fetch: fake });
  await computeRoute({ provider: "here", points: pts, vehicle: b.trip.vehicle, weightT: 4.4, keys: { here: "k" }, fetch: fake });
  const q1 = new URL(urls[0]!).searchParams, q2 = new URL(urls[1]!).searchParams;
  assert.equal(q1.get("transportMode"), "car");
  assert.equal(q1.get("vehicle[grossWeight]"), "3500");
  assert.equal(q2.get("transportMode"), "truck");
  assert.equal(q2.get("vehicle[height]"), "300");
  assert.equal(q2.get("vehicle[length]"), "800");
  assert.deepEqual(q2.getAll("via"), ["56.670000,-5.000000"]);
  assert.equal(light.km, 50);
  assert.deepEqual(light.warnings, ["Hinweis"]);
  await assert.rejects(computeRoute({ provider: "here", points: pts, vehicle: b.trip.vehicle, weightT: 4.4, keys: {}, fetch: fake }), /kein API-Schlüssel/);
});

test("HERE: Maut je Teilstrecke, günstigster Tarif, Vignetten getrennt", async () => {
  const { sumTolls } = await import("../src/index.js");
  const b = bundle();
  const poly = "BFoz5xJ67i1B1B7PzIhaxL7Y";
  let url = "";
  const fake = async (u: string) => {
    url = u;
    return {
      ok: true, status: 200, text: async () => "", json: async () => ({ routes: [{ sections: [
        { polyline: poly, summary: { length: 50000, duration: 3600 }, tolls: [
          { countryCode: "FRA", tollSystem: "SANEF", fares: [
            { name: "A26", price: { type: "value", currency: "EUR", value: 21.4 }, paymentMethods: ["cash"] },
            { name: "A26", price: { type: "value", currency: "EUR", value: 19.9 }, paymentMethods: ["transponder"] },
          ] },
          { countryCode: "AUT", tollSystem: "VIGNETTE AUSTRIA", fares: [{ name: "10-Tages-Vignette", price: { type: "value", currency: "EUR", value: 12.8 } }] },
        ] },
        { polyline: poly, summary: { length: 30000, duration: 1800 }, tolls: [
          { countryCode: "GBR", tollSystem: "DARTFORD", fares: [{ name: "Dart Charge", price: { type: "value", currency: "GBP", value: 2.5 }, convertedPrice: { type: "value", currency: "EUR", value: 2.95 } }] },
          { countryCode: "CHE", tollSystem: "BRÜCKE", fares: [{ name: "x", price: { type: "value", currency: "CHF", value: 5 } }] },
        ] },
      ] }] }),
    };
  };
  const r = await computeRoute({ provider: "here", points: routePoints(b, b.stages[1]!), vehicle: b.trip.vehicle, weightT: 4.4, keys: { here: "k" }, fetch: fake });
  const q = new URL(url).searchParams;
  assert.match(q.get("return")!, /tolls/);
  assert.equal(q.get("currency"), "EUR");
  assert.equal(r.toll?.eur, 22.85); // 19,90 (günstigster Tarif) + 2,95; Vignette nicht
  assert.deepEqual(r.legs.map((l) => l.tollEur), [19.9, 2.95]);
  assert.deepEqual(r.toll?.vignettes, [{ name: "VIGNETTE AUSTRIA", country: "AUT", eur: 12.8 }]);
  assert.deepEqual(r.toll?.countries, ["FRA", "AUT", "GBR", "CHE"]);
  assert.equal(r.toll?.incomplete, true); // CHF ohne Umrechnung
  const sum = sumTolls([r.toll, undefined, r.toll]);
  assert.equal(sum?.eur, 45.7);
  assert.equal(sum?.vignettes.length, 1);
});

test("Abweichungen: Abschnitt der leichten Route, den die schwere meidet", async () => {
  const { divergentSections } = await import("../src/index.js");
  // gemeinsamer Anfang und Schluss, dazwischen nimmt die leichte Route einen Bogen nach Norden
  const line = (a: [number, number], b: [number, number], n: number) => Array.from({ length: n + 1 }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n] as [number, number]);
  const heavy = line([56.0, -5.0], [56.0, -4.0], 100);
  const light = [...line([56.0, -5.0], [56.0, -4.7], 30), ...line([56.0, -4.7], [56.05, -4.5], 20).slice(1), ...line([56.05, -4.5], [56.0, -4.3], 20).slice(1), ...line([56.0, -4.3], [56.0, -4.0], 30).slice(1)];
  const s = divergentSections(light, heavy);
  assert.equal(s.length, 1);
  assert.ok(s[0]!.km > 20 && s[0]!.km < 30, `km ${s[0]!.km}`);
  assert.deepEqual(divergentSections(heavy, heavy), []);
});

test("Google: Pkw-Route, Teilstrecken, wird nicht gespeichert", async () => {
  const b = bundle();
  let req: any;
  const fake = async (u: string, i?: { headers?: Record<string, string>; body?: string }) => {
    req = { u, h: i!.headers, b: JSON.parse(i!.body!) };
    return { ok: true, status: 200, text: async () => "", json: async () => ({ routes: [{ distanceMeters: 101500, duration: "6300s", polyline: { encodedPolyline: "_p~iF~ps|U_ulLnnqC" }, legs: [{ distanceMeters: 40000, duration: "2400s" }, { distanceMeters: 61500, duration: "3900s" }] }] }) };
  };
  const r = await computeRoute({ provider: "google", points: routePoints(b, b.stages[1]!), vehicle: b.trip.vehicle, weightT: 0, keys: { google: "g" }, fetch: fake });
  assert.equal(req.h["X-Goog-Api-Key"], "g");
  assert.equal(req.b.travelMode, "DRIVE");
  assert.equal(req.b.intermediates.length, 1);
  assert.ok(!req.h["X-Goog-FieldMask"].includes("steps"));
  assert.equal(r.km, 101.5);
  assert.equal(r.minutes, 105);
  assert.deepEqual(r.legs, [{ km: 40, minutes: 40 }, { km: 61.5, minutes: 65 }]);
  assert.throws(() => storeRoute(b, 2, r, "t"), /nicht dauerhaft/);
});
