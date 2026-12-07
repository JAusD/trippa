import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_POI_CATEGORIES, DEFAULT_STAY_TYPES, Trip, answerPinchCheck, applyChanges, assessTag, checkOsm, dropPinchCheck,
  matchPinchCheck, newStage, overpassQuery, parseMeters, parseWeightT, pinchId, requestPinchCheck, thin, type TripBundle,
} from "../src/index.js";

const vehicle = { lengthM: 7.5, heightM: 3, weightT: 4.4, lengthWithRackM: 8, dog: true };
function bundle(): TripBundle {
  const trip = Trip.parse({
    id: "t", name: "Test", startDate: "2027-05-16", endDate: "2027-05-30", vehicle,
    poiCategories: DEFAULT_POI_CATEGORIES, stayTypes: DEFAULT_STAY_TYPES, updatedAt: "x", updatedBy: "x",
  });
  const b: TripBundle = { trip, stages: [], stays: [], pois: [] };
  return applyChanges(b, [{ op: "put", kind: "stages", item: newStage(b, "t") }]);
}
const coords: [number, number][] = [[54.95, -1.95], [54.951, -1.952], [54.952, -1.954], [54.953, -1.956]];

test("OSM-Werte lesen: Gewicht und Maße in verschiedenen Einheiten", () => {
  assert.equal(parseWeightT("3"), 3);
  assert.equal(parseWeightT("7,5 t"), 7.5);
  assert.equal(parseWeightT("3500 kg"), 3.5);
  assert.equal(parseWeightT("none"), undefined);
  assert.equal(parseMeters("3.4 m"), 3.4);
  assert.ok(Math.abs(parseMeters(`11'6"`)! - 3.505) < 0.01);
  assert.ok(Math.abs(parseMeters("10 ft")! - 3.048) < 0.01);
});

test("OSM-Merkmale bewerten: was betrifft das Fahrzeug mit 4,4 t?", () => {
  assert.equal(assessTag("maxweight", "3", vehicle, 4.4).relevant, true);
  assert.equal(assessTag("maxweight", "7.5", vehicle, 4.4).relevant, false);
  assert.equal(assessTag("maxheight", "2.9", vehicle, 4.4).relevant, true);
  assert.equal(assessTag("maxlength", "10", vehicle, 4.4).relevant, false);
  assert.equal(assessTag("hgv", "no", vehicle, 4.4).relevant, true);
  assert.equal(assessTag("hgv", "no", vehicle, 3.5).relevant, false);
  assert.equal(assessTag("goods", "no", vehicle, 4.4).relevant, false);
  const c = assessTag("maxweight:conditional", "3.5 @ (Mo-Fr 07:00-19:00)", vehicle, 4.4);
  assert.equal(c.relevant, true);
  assert.match(c.reason, /zeitweise: Mo-Fr/);
});

test("Overpass-Abfrage: dünnt lange Abschnitte aus und fragt Beschränkungen und Namen ab", () => {
  // Gerade: zwei Punkte genügen; Zickzack: höchstens 150 Punkte, Ende bleibt
  const straight = Array.from({ length: 500 }, (_, i) => [54 + i / 1000, -2] as [number, number]);
  assert.equal(thin(straight).length, 2);
  const zigzag = Array.from({ length: 500 }, (_, i) => [54 + i / 1000, -2 + (i % 2) * 0.001] as [number, number]);
  assert.equal(thin(zigzag).length, 150);
  assert.deepEqual(thin(zigzag).at(-1), zigzag.at(-1));
  const q = overpassQuery(coords);
  assert.match(q, /way\(around:20,54\.950000,-1\.950000/);
  assert.match(q, /max\(weight\|/);
});

test("checkOsm wertet die Overpass-Antwort aus", async () => {
  let body = "";
  const fetch = async (_u: string, init?: { body?: string }) => {
    body = init?.body ?? "";
    const data = {
        elements: [
          { type: "way", id: 1, tags: { highway: "unclassified", name: "Millfield Road", bridge: "yes", maxweight: "3" } },
          { type: "way", id: 2, tags: { highway: "primary", ref: "A68" } },
          { type: "way", id: 3, tags: { highway: "residential", name: "Station Road", maxweight: "18" } },
        ],
    };
    return { ok: true, status: 200, text: async () => JSON.stringify(data), json: async () => data };
  };
  const r = await checkOsm({ coords, vehicle, heavyT: 4.4, fetch });
  assert.match(decodeURIComponent(body), /^data=\[out:json\]/);
  assert.deepEqual(r.roads, ["Millfield Road", "A68", "Station Road"]);
  assert.equal(r.findings.length, 2);
  assert.equal(r.findings[0]!.relevant, true);
  assert.equal(r.findings[0]!.name, "Millfield Road, Brücke");
  assert.equal(r.findings[0]!.osm, "way/1");
  await assert.rejects(checkOsm({ coords, vehicle, heavyT: 4.4, fetch: async () => ({ ok: false, status: 429, json: async () => ({}), text: async () => "" }) }), /zu viele Anfragen bei allen 3 Servern/);
});

test("checkOsm fragt bei Überlastung den nächsten Server", async () => {
  const asked: string[] = [];
  const fetch = async (u: string) => {
    asked.push(u);
    if (asked.length === 1) return { ok: false, status: 502, json: async () => ({}), text: async () => "" };
    if (asked.length === 2) throw new Error("Netzwerk");
    const data = { elements: [{ type: "way", id: 9, tags: { highway: "primary", ref: "A68", maxweight: "2" } }] };
    return { ok: true, status: 200, text: async () => JSON.stringify(data), json: async () => data };
  };
  const r = await checkOsm({ coords, vehicle, heavyT: 4.4, fetch });
  assert.equal(asked.length, 3);
  assert.equal(r.findings[0]!.relevant, true);
  // Fehler in der Abfrage (400): kein weiterer Server
  const asked2: string[] = [];
  await assert.rejects(checkOsm({ coords, vehicle, heavyT: 4.4, fetch: async (u: string) => { asked2.push(u); return { ok: false, status: 400, json: async () => ({}), text: async () => "" }; } }), /Fehler 400/);
  assert.equal(asked2.length, 1);
});

test("Rechercheauftrag anlegen, erneuern, beantworten und entfernen", () => {
  let b = bundle();
  const d = { provider: "stadia" as const, lightT: 3.5, heavyT: 4.4, km: 1.2, coords };
  b = applyChanges(b, [requestPinchCheck(b, 1, { ...d, roads: ["A68"], note: "Brücke?" }, "anna")]);
  const c = b.stages[0]!.pinchChecks[0]!;
  assert.equal(c.id, pinchId("stadia", 3.5, coords[2]!));
  assert.equal(c.status, "offen");
  assert.deepEqual(c.mid, coords[2]);
  assert.equal(b.stages[0]!.updatedBy, "anna");
  // leicht verschobene Route findet denselben Auftrag
  const moved = coords.map(([a, o]) => [a + 0.0003, o] as [number, number]);
  assert.equal(matchPinchCheck(b.stages[0]!.pinchChecks, { ...d, coords: moved })?.id, c.id);
  assert.equal(matchPinchCheck(b.stages[0]!.pinchChecks, { ...d, provider: "here", coords }), undefined);

  b = applyChanges(b, [answerPinchCheck(b, 1, c.id, { summary: "Brücke Millfield Road: 3 t", cause: "gewicht", relevant: "ja", sources: [{ label: "OSM", url: "https://www.openstreetmap.org/way/1" }] }, "claude")]);
  const a = b.stages[0]!.pinchChecks[0]!;
  assert.equal(a.status, "erledigt");
  assert.equal(a.answer?.answeredBy, "claude");
  assert.throws(() => answerPinchCheck(b, 1, c.id, { summary: "x", cause: "falsch" as any, relevant: "ja" }, "x"));

  // erneut anfordern: wieder offen, Straßen bleiben, Antwort entfällt
  b = applyChanges(b, [requestPinchCheck(b, 1, { ...d, coords: moved }, "anna")]);
  assert.equal(b.stages[0]!.pinchChecks.length, 1);
  assert.equal(b.stages[0]!.pinchChecks[0]!.status, "offen");
  assert.equal(b.stages[0]!.pinchChecks[0]!.answer, undefined);
  assert.deepEqual(b.stages[0]!.pinchChecks[0]!.roads, ["A68"]);

  b = applyChanges(b, [dropPinchCheck(b, 1, c.id, "anna")]);
  assert.equal(b.stages[0]!.pinchChecks.length, 0);
});

test("checkOsm: Fehlerseite statt JSON gilt als Serverstörung, nächster Server", async () => {
  const asked: string[] = [];
  const fetch = async (u: string) => {
    asked.push(u);
    const body = asked.length === 1
      ? "<?xml version=\"1.0\"?><osm><remark>runtime error: open64: 0 Success /osm3s_osm_base Dispatcher_Client::request_read_and_idx::timeout. The server is probably too busy to handle your request.</remark></osm>"
      : asked.length === 2
        ? JSON.stringify({ elements: [], remark: "runtime error: Query timed out in \"query\" at line 1 after 26 seconds." })
        : JSON.stringify({ elements: [{ type: "way", id: 5, tags: { highway: "primary", ref: "A9" } }] });
    return { ok: true, status: 200, json: async () => JSON.parse(body), text: async () => body };
  };
  const r = await checkOsm({ coords, vehicle, heavyT: 4.4, fetch });
  assert.equal(asked.length, 3);
  assert.deepEqual(r.roads, ["A9"]);
  const html = async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError("JSON.parse"); }, text: async () => "<html>Bad Gateway</html>" });
  await assert.rejects(checkOsm({ coords, vehicle, heavyT: 4.4, fetch: html }), /Fehlerseite statt Daten bei allen 3 Servern/);
});
