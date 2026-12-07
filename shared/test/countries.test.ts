import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  COUNTRIES, Country, CountryNote, noteMatches, noteStatus, notesFor, worstStatus,
  parseAa, parseFcdo, fetchAdvisories, sectionCountries, tripCountries, tripMonths, loadCoder,
} from "../src/index.js";
import type { TripBundle } from "../src/index.js";

const note = (over: Partial<CountryNote> = {}): CountryNote => CountryNote.parse({
  id: "x", topic: "verkehr", title: "Titel", text: "Text",
  sources: [{ label: "Quelle", url: "https://example.org/" }],
  checkedAt: "2026-06-01", checkedBy: "test", ...over,
});

test("Hinweise brauchen eine Quelle", () => {
  assert.throws(() => CountryNote.parse({ id: "x", topic: "verkehr", title: "T", text: "T", sources: [], checkedAt: "2026-06-01", checkedBy: "test" }));
});

test("Ampel richtet sich nach Prüffrist und Gültigkeit", () => {
  const n = note({ checkedAt: "2026-06-01", topic: "verkehr" }); // Frist 12 Monate
  assert.equal(noteStatus(n, new Date("2026-12-07")), "aktuell");
  assert.equal(noteStatus(n, new Date("2027-05-20")), "faellig");
  assert.equal(noteStatus(n, new Date("2027-07-01")), "veraltet");
  assert.equal(noteStatus(note({ validUntil: "2026-01-01" }), new Date("2026-12-07")), "veraltet");
  // Einreise hat eine kürzere Frist als Verkehr
  assert.equal(noteStatus(note({ topic: "einreise" }), new Date("2026-10-01")), "veraltet");
});

test("schlechtester Zustand einer Liste zählt", () => {
  const today = new Date("2026-12-07");
  assert.equal(worstStatus([], today), "aktuell");
  assert.equal(worstStatus([note({ checkedAt: "2026-12-01" }), note({ topic: "einreise", checkedAt: "2020-01-01" })], today), "veraltet");
});

test("Filter nach Fahrzeug, Hund, Monat und Teilgebiet", () => {
  const schwer = note({ appliesTo: { overWeightT: 3.5 } });
  assert.equal(noteMatches(schwer, { weightT: 4.4 }), true);
  assert.equal(noteMatches(schwer, { weightT: 3.0 }), false);
  assert.equal(noteMatches(schwer, undefined), true, "ohne Filter gilt alles");

  const hund = note({ appliesTo: { dog: true } });
  assert.equal(noteMatches(hund, { dog: false }), false);

  const winter = note({ appliesTo: { months: [11, 12, 1] } });
  assert.equal(noteMatches(winter, { months: [5, 6] }), false);
  assert.equal(noteMatches(winter, { months: [12] }), true);

  const sct = note({ region: "sct" });
  assert.equal(noteMatches(sct, undefined, "eng"), false);
  assert.equal(noteMatches(sct, undefined, "sct"), true);
  assert.equal(noteMatches(sct, undefined, undefined), true, "ohne Teilgebiet alles zeigen");
});

test("Hinweise kommen in Kapitelreihenfolge", () => {
  const c = Country.parse({
    id: "xx", name: "Test",
    notes: [note({ id: "a", topic: "maut" }), note({ id: "b", topic: "notfall" }), note({ id: "c", topic: "einreise" })],
  });
  assert.deepEqual(notesFor(c).map((n) => n.topic), ["notfall", "einreise", "maut"]);
});

test("mitgelieferte Länder sind gültig und haben Quellen", () => {
  assert.ok(COUNTRIES.gb && COUNTRIES.fr && COUNTRIES.nl && COUNTRIES.be);
  for (const c of Object.values(COUNTRIES)) {
    Country.parse(c);
    for (const n of c.notes) assert.ok(n.sources.length > 0 && n.checkedAt, `${c.id}/${n.id} braucht Quelle und Prüfdatum`);
  }
  assert.ok(COUNTRIES.gb!.notes.some((n) => n.region === "sct"), "Schottland hat eigene Hinweise");
});

test("Antwort des Auswärtigen Amts lesen", () => {
  const data = {
    response: {
      lastModified: 1791881484,
      "206408": { countryCode: "GB", countryName: "Vereinigtes Königreich", lastModified: 1791881484, warning: false, partialWarning: false, situationWarning: false },
      "209524": { countryCode: "FR", countryName: "Frankreich", lastModified: 1792503879, warning: false, partialWarning: true, situationWarning: false },
      contentList: ["206408"],
    },
  };
  const out = parseAa(data, "2026-12-07T00:00:00.000Z");
  assert.equal(out.gb!.level, "keine");
  assert.equal(out.fr!.level, "teilwarnung");
  assert.equal(out.gb!.sourceUpdatedAt, new Date(1791881484000).toISOString());
  assert.deepEqual(parseAa({}, "x"), {}, "unbekannte Antwort stürzt nicht ab");
  assert.deepEqual(parseAa(null, "x"), {});
});

test("FCDO-Seite lesen", () => {
  const a = parseFcdo({ public_updated_at: "2026-12-01T11:36:06+00:00", details: { alert_status: [], change_description: "Neue Hinweise" } }, "france", "jetzt");
  assert.equal(a!.level, "keine");
  assert.equal(a!.summary, "Neue Hinweise");
  assert.equal(parseFcdo({ details: { alert_status: ["avoid_all_travel"] } }, "x", "jetzt")!.level, "situation");
  assert.equal(parseFcdo(null, "x", "jetzt"), null);
});

test("fehlgeschlagener Abruf meldet den Fehler, statt zu werfen", async () => {
  const r = await fetchAdvisories(["fr"], {
    fetcher: async () => { throw new Error("offline"); },
  });
  assert.deepEqual(r.byCountry, {});
  assert.equal(r.errors.length, 2, "ein Fehler je Quelle");
  assert.ok(r.errors[0]!.includes("offline"));
});

test("Abruf liefert Warnstufen je Land", async () => {
  const r = await fetchAdvisories(["fr"], {
    now: () => "2026-12-07T00:00:00.000Z",
    fetcher: async (url) => new Response(JSON.stringify(
      url.includes("travelwarning")
        ? { response: { "1": { countryCode: "FR", lastModified: 1792503879, warning: true } } }
        : { public_updated_at: "2026-12-01T00:00:00Z", details: { alert_status: [] } },
    )),
  });
  assert.equal(r.errors.length, 0);
  assert.deepEqual(r.byCountry.fr!.map((a) => `${a.provider}:${a.level}`).sort(), ["aa:warnung", "fcdo:keine"]);
});

test("Monate einer Reise", () => {
  assert.deepEqual(tripMonths("2027-05-20", "2027-06-10"), [5, 6]);
  assert.deepEqual(tripMonths("2027-05-20", "2027-05-25"), [5]);
  assert.deepEqual(tripMonths("2027-05-20", "2027-01-01"), [], "Ende vor Anfang");
  assert.deepEqual(tripMonths("", ""), []);
});

test("Länder aus Abschnitten", () => {
  assert.deepEqual(sectionCountries({ sections: [
    { id: "a", name: "A", startDay: 1, countries: ["FR", "ES"] },
    { id: "b", name: "B", startDay: 5, countries: ["ES"] },
  ] as never }), ["fr", "es"]);
  assert.deepEqual(sectionCountries({}), [], "alte Reise ohne Abschnitte");
});

const bundle = (over: Partial<TripBundle> = {}): TripBundle => ({
  trip: {
    id: "t", name: "Test", startDate: "2027-05-01", endDate: "2027-05-20", updatedAt: "", updatedBy: "",
    vehicles: [], members: [], defaultMap: "google", sections: [], poiCategories: [], stayTypes: [],
  } as never,
  stages: [], stays: [], pois: [], ...over,
});

test("Länder einer Reise aus Punkten, mit Teilgebiet und Durchfahrt", async () => {
  const cc = await loadCoder();
  const b = bundle({
    // Calais (FR) über Belgien nach Edinburgh (Schottland)
    stages: [{ day: 1, waypoints: [[50.95, 1.85], [51.2, 3.2], [55.95, -3.19]] } as never],
    stays: [{ id: "s", lat: 55.95, lon: -3.19 } as never],
  });
  const out = tripCountries(cc, b);
  const gb = out.find((c) => c.id === "gb");
  assert.ok(gb, "Schottland zählt zu GB");
  assert.deepEqual(gb!.regions, ["sct"]);
  assert.equal(gb!.transit, false);
  const be = out.find((c) => c.id === "be");
  assert.equal(be!.transit, true, "Belgien wird nur durchfahren");
  assert.equal(out.at(-1)!.transit, true, "Durchfahrten stehen hinten");
});

test("Reise ohne Länderfelder und ohne Punkte ergibt keine Länder", async () => {
  const cc = await loadCoder();
  assert.deepEqual(tripCountries(cc, bundle()), []);
  // Etappe ohne waypoints (alte Daten)
  assert.deepEqual(tripCountries(cc, bundle({ stages: [{ day: 1 } as never] })), []);
});

test("Land aus einem Abschnitt gilt nicht als Durchfahrt", async () => {
  const cc = await loadCoder();
  const b = bundle();
  (b.trip as { sections: unknown[] }).sections = [{ id: "a", name: "Spanien", startDay: 1, countries: ["ES"] }];
  assert.deepEqual(tripCountries(cc, b), [{ id: "es", regions: [], transit: false }]);
});

test("Länder von Hand hinzufügen und ausblenden", async () => {
  const { addTripCountry, removeTripCountry, chosenCountries, applyChanges, normalizeTrip } = await import("../src/index.js");
  const derived = [{ id: "gb", regions: ["sct"], transit: false }, { id: "nl", regions: [], transit: true }];
  let b: TripBundle = {
    trip: normalizeTrip({ id: "t", name: "T", startDate: "2027-05-01", endDate: "2027-05-02", updatedAt: "", updatedBy: "", poiCategories: [], stayTypes: [] } as never),
    stages: [], stays: [], pois: [],
  };
  delete (b.trip as { countryChoice?: unknown }).countryChoice;
  assert.deepEqual(chosenCountries(derived, b.trip).map((c) => c.id), ["gb", "nl"], "alte Reise ohne Feld");
  assert.deepEqual(normalizeTrip(b.trip).countryChoice, { add: [], hide: [] });
  b = applyChanges(b, [removeTripCountry(b, "nl", "x")]);
  b = applyChanges(b, [addTripCountry(b, "FR", "x")]);
  const ids = chosenCountries(derived, b.trip);
  assert.deepEqual(ids.map((c) => c.id), ["gb", "fr"]);
  assert.equal(ids[1]!.manual, true);
  assert.equal(b.trip.updatedBy, "x");
  b = applyChanges(b, [addTripCountry(b, "nl", "x"), ]);
  b = applyChanges(b, [removeTripCountry(b, "fr", "x", false)]);
  assert.deepEqual(b.trip.countryChoice.hide, [], "von Hand hinzugefügtes Land wird nicht ausgeblendet");
  assert.deepEqual(chosenCountries(derived, b.trip).map((c) => c.id), ["gb", "nl"], "wieder eingeblendet, FR weg");
  assert.throws(() => addTripCountry(b, "Frankreich", "x"), /kein Länderkürzel/);
});
