import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileStore, requestPinchCheck } from "@trippa/shared";
import { TOOLS, type Ctx } from "../src/tools.js";

const tool = (n: string) => TOOLS.find((t) => t.name === n)! as any;
const ctx: Ctx = { store: new FileStore(mkdtempSync(join(tmpdir(), "rp-mcp-"))), actor: "claude" };
const call = (n: string, a: any) => tool(n).run(ctx, a);

test("Reise anlegen, Etappe, POI und Platz planen", async () => {
  await call("create_trip", { name: "Norwegen 2028", startDate: "2028-06-01", endDate: "2028-06-20" });
  assert.deepEqual((await call("list_trips", {})).map((t: any) => t.id), ["norwegen-2028"]);
  await call("set_stage", { tripId: "norwegen-2028", day: 1, title: "Kiel → Oslo", waypoints: [], poiIds: [], optional: false });
  const poi = await call("add_poi", { tripId: "norwegen-2028", name: "Preikestolen", lat: 58.986, lon: 6.19, categories: ["Natur"], priority: "Must", day: 1 });
  assert.equal(poi.id, "preikestolen");
  await assert.rejects(call("add_poi", { tripId: "norwegen-2028", name: "X", lat: 1, lon: 1, categories: ["Unbekannt"], priority: "Must" }), /Unbekannte Kategorie/);
  const stay = await call("add_stay", {
    tripId: "norwegen-2028", name: "Platz am Fjord", lat: 58.98, lon: 6.18, type: "Stellplatz",
    source: { kind: "park4night", id: "123", url: "https://park4night.com/de/place/123" }, amenities: { power: true, water: true },
  });
  assert.equal(stay.id, "p4n-123");
  assert.equal(stay.amenities.disposal, null);
  await call("plan_on_stage", { tripId: "norwegen-2028", day: 1, stayId: "p4n-123" });
  const t = await call("get_trip", { tripId: "norwegen-2028" });
  assert.equal(t.stages[0].stay.name, "Platz am Fjord");
  assert.equal(t.stages[0].pois[0].name, "Preikestolen");

  const upd = await call("update_stay", { tripId: "norwegen-2028", id: "p4n-123", patch: { amenities: { disposal: true }, dogs: "ja" } });
  assert.equal(upd.amenities.power, true);
  assert.equal(upd.amenities.disposal, true);

  const found = await call("find_items", { tripId: "norwegen-2028", kind: "stays", amenities: ["power", "disposal"], dogs: ["ja"], near: { lat: 58.98, lon: 6.18, radiusKm: 5 }, limit: 10 });
  assert.equal(found.total, 1);
  const none = await call("find_items", { tripId: "norwegen-2028", kind: "pois", priority: ["Could"], limit: 10 });
  assert.equal(none.total, 0);

  await call("delete_item", { tripId: "norwegen-2028", kind: "pois", id: "preikestolen" });
  const t2 = await call("get_trip", { tripId: "norwegen-2028" });
  assert.equal(t2.stages[0].pois.length, 0);
  assert.match(await call("export_kml", { tripId: "norwegen-2028" }), /Platz am Fjord/);
});

test("compute_route speichert Stadia-Routen, HERE nur als Antwort", async () => {
  const shape = "_p~iF~ps|U_ulLnnqC"; // zwei Punkte, Genauigkeit egal für den Test
  const fetch = async (u: string) => ({
    ok: true, status: 200, text: async () => "",
    json: async () => u.includes("stadiamaps")
      ? { trip: { legs: [{ shape }], summary: { length: 120, time: 9000 } } }
      : { routes: [{ sections: [{ polyline: "BFoz5xJ67i1B1B7PzIhaxL7Y", summary: { length: 118000, duration: 8400 } }] }] },
  });
  const c: Ctx = { ...ctx, routeKeys: { here: "k" }, fetch };
  const run = (n: string, a: any) => tool(n).run(c, a);
  await run("create_trip", { name: "Route Test", startDate: "2028-06-01", endDate: "2028-06-05" });
  await run("set_stage", { tripId: "route-test", day: 1, title: "A → B", waypoints: [[56.82, -5.1], [56.41, -5.47]], poiIds: [], optional: false });
  const r = await run("compute_route", { tripId: "route-test", day: 1 });
  assert.deepEqual(r.routes.map((x: any) => [x.provider, x.weightT, x.saved]), [["stadia", 4.4, true], ["stadia", 3.5, true], ["here", 4.4, false], ["here", 3.5, false]]);
  const t = await run("get_trip", { tripId: "route-test" });
  assert.equal(t.stages[0].km, 120);
  assert.equal(t.stages[0].driveTime, "2:30");
  assert.deepEqual(t.stages[0].routes.map((x: any) => x.weightT), [4.4, 3.5]);
});

test("Engstellen-Recherche: offene Aufträge lesen und beantworten", async () => {
  const run = (n: string, a: any) => tool(n).run(ctx, a);
  await run("create_trip", { name: "Pinch Test", startDate: "2028-07-01", endDate: "2028-07-05" });
  await run("set_stage", { tripId: "pinch-test", day: 1, title: "A → B", waypoints: [], poiIds: [], optional: false });
  const b = (await ctx.store.getTrip("pinch-test"))!;
  const ch = requestPinchCheck(b, 1, { provider: "here", lightT: 3.5, heavyT: 4.4, km: 2, coords: [[54.95, -1.95], [54.96, -1.96]], roads: ["A68"] }, "anna");
  await ctx.store.putItem("pinch-test", "stages", (ch as any).item);
  const open = await run("list_pinch_checks", { tripId: "pinch-test", status: "offen" });
  assert.equal(open.checks.length, 1);
  assert.equal(open.checks[0].provider, "HERE");
  assert.match(open.checks[0].links.osm, /openstreetmap/);
  const id = open.checks[0].checkId;
  const a = await run("answer_pinch_check", { tripId: "pinch-test", day: 1, checkId: id, summary: "Sperrung A68 bis April 2027", cause: "sperrung", relevant: "ja", validUntil: "2027-04-30", sources: [] });
  assert.equal(a.status, "erledigt");
  assert.equal((await run("list_pinch_checks", { tripId: "pinch-test", status: "offen" })).checks.length, 0);
  const t = await run("get_trip", { tripId: "pinch-test" });
  assert.deepEqual(t.stages[0].pinchChecks, { offen: 0, erledigt: 1 });
});

test("Fahrzeugprofile über MCP: altes vehicle-Format, Profile, Etappe, Route", async () => {
  await call("create_trip", { name: "Profile 2029", startDate: "2029-06-01", endDate: "2029-06-10", vehicle: { lengthM: 6, heightM: 2.9, weightT: 3.8, dog: false } });
  let t = await call("get_trip", { tripId: "profile-2029" });
  assert.equal(t.vehicles.length, 1);
  assert.equal(t.vehicles[0].lengthM, 6);
  // altes update_trip mit vehicle ändert das Standardprofil
  await call("update_trip", { tripId: "profile-2029", patch: { vehicle: { lengthM: 6.5, heightM: 2.9, weightT: 3.8, dog: false } } });
  t = await call("get_trip", { tripId: "profile-2029" });
  assert.equal(t.vehicles[0].lengthM, 6.5);
  const vehicles = [...t.vehicles.map(({ default: _d, prefsText: _p, ...v }: any) => v),
    { id: "4x4", name: "4x4", lengthM: 5.5, heightM: 2.7, weightT: 3.2, dog: false, prefs: { unpaved: "nutzen" } }];
  await call("update_trip", { tripId: "profile-2029", patch: { vehicles } });
  await call("set_stage", { tripId: "profile-2029", day: 1, title: "A → B", waypoints: [[60, 10], [60.1, 10.2]], poiIds: [], optional: false });
  await assert.rejects(call("update_stage", { tripId: "profile-2029", day: 1, patch: { vehicleId: "nix" } }), /Fahrzeug nix/);
  await call("update_stage", { tripId: "profile-2029", day: 1, patch: { vehicleId: "4x4" } });
  const sent: any[] = [];
  const c2: Ctx = { ...ctx, fetch: async (_u: string, i?: any) => {
    sent.push(JSON.parse(i.body));
    return { ok: true, status: 200, text: async () => "", json: async () => ({ trip: { legs: [{ shape: "", summary: { length: 10, time: 600 } }], summary: { length: 10, time: 600 } } }) };
  } };
  const res = await tool("compute_route").run(c2, { tripId: "profile-2029", day: 1, providers: ["stadia"], save: false });
  assert.equal(res.vehicle.id, "4x4");
  assert.deepEqual(sent.map((s) => s.costing_options.truck.weight), [3.5, 3.2].sort((a, b) => b - a));
  assert.equal(sent[0].costing_options.truck.use_tracks, 1);
});

test("Landesinfo-Recherche: offene Länder auflisten und Ergebnis speichern", async () => {
  await call("create_trip", { name: "Italien 2028", startDate: "2028-09-01", endDate: "2028-09-20" });
  // POI in Italien und in Frankreich (Frankreich hat mitgelieferte Hinweise)
  await call("add_poi", { tripId: "italien-2028", name: "Florenz", lat: 43.77, lon: 11.25, categories: ["Stadt"], priority: "Must" }).catch(async () => {
    const t = await call("get_trip", { tripId: "italien-2028" });
    await call("add_poi", { tripId: "italien-2028", name: "Florenz", lat: 43.77, lon: 11.25, categories: [t.poiCategories[0]], priority: "Must" });
  });
  const before = await call("list_country_research", { tripId: "italien-2028" });
  assert.deepEqual(before.countries.map((c: any) => [c.country, c.state]), [["it", "fehlt"]]);
  assert.match(before.guide, /haustiere/);
  assert.match(before.guide, /wohnmobil/);
  assert.ok(before.pets, "Haustiere im Rahmen");

  const country = {
    id: "it", name: "Italien", regions: [], basics: { drivingSide: "rechts", currency: "EUR", emergency: "112" },
    notes: [{
      id: "it-ztl", topic: "umweltzonen", title: "ZTL", text: "Zufahrtsbeschränkte Zonen in Altstädten, Kontrolle per Kamera.",
      todo: { text: "ZTL der Zielorte prüfen", when: "vorher" },
      sources: [{ label: "Beispielquelle", url: "https://example.org/ztl" }], checkedAt: "2026-12-07", checkedBy: "claude-recherche", verified: "web",
    }],
  };
  const bad = { ...country, notes: [{ ...country.notes[0], sources: [] }] };
  await assert.rejects(call("save_country_info", { tripId: "italien-2028", country: bad }), /Quelle/);
  const saved = await call("save_country_info", { tripId: "italien-2028", country });
  assert.equal(saved.notes, 1);
  const after = await call("list_country_research", { tripId: "italien-2028" });
  assert.deepEqual(after.countries, []);
  const all = await call("list_country_research", { tripId: "italien-2028", all: true });
  assert.equal(all.countries[0].state, "aktuell");
  assert.deepEqual(all.countries[0].existingNoteIds, ["it-ztl"]);
});
