import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import {
  CaptureInbox, DEFAULT_POI_CATEGORIES, DEFAULT_STAY_TYPES, Trip, applyChanges, bookmarkletCode, captureFromHash, captureMergePatch,
  captureStayFields, collectPage, encodeCapture, extractSite, findDuplicate, inboxHandler, matchStayType, newStay,
  type CapturePage, type SiteCapture, type TripBundle,
} from "../src/index.js";

const page = (p: Partial<CapturePage>): CapturePage => ({
  url: "https://www.searchforsites.co.uk/sites.php?id=12345", title: "Example Site | searchforsites", text: "",
  jsonLd: [], meta: {}, links: [], attrs: [], scripts: "", ...p,
});

function bundle(): TripBundle {
  const trip = Trip.parse({
    id: "t", name: "Test", startDate: "2027-05-16", endDate: "2027-05-30",
    vehicle: { lengthM: 7.5, heightM: 3, weightT: 4.4, dog: true },
    poiCategories: DEFAULT_POI_CATEGORIES, stayTypes: DEFAULT_STAY_TYPES, updatedAt: "x", updatedBy: "x",
  });
  return { trip, stages: [], stays: [], pois: [] };
}

test("Searchforsites: Portal, ID, Name aus Titel, Position aus Google-Maps-Link, Ausstattung aus Zeilen", () => {
  const c = extractSite(page({
    h1: "Glencoe Mountain Aire",
    links: ["https://www.google.com/maps/dir/?api=1&destination=56.6271,-4.8381"],
    text: "Glencoe Mountain Aire\nType: Aire\nPrice: £15 per night\nFacilities\nElectric hook-up\nWater\nToilets\nNo showers\nChemical toilet disposal\nDogs allowed\nAddress: Kingshouse, Glencoe PH49 4HZ",
  }));
  assert.equal(c.portal, "searchforsites");
  assert.equal(c.id, "12345");
  assert.equal(c.name, "Glencoe Mountain Aire");
  assert.equal(c.lat, 56.6271);
  assert.equal(c.lon, -4.8381);
  assert.equal(c.coordFrom, "link");
  assert.equal(c.price, "£15 per night");
  assert.deepEqual(c.amenities, { power: true, water: true, disposal: true, wc: true, shower: false });
  assert.equal(c.dogs, "ja");
  assert.equal(c.address, "Kingshouse, Glencoe PH49 4HZ");
  assert.equal(c.type, "Aire");
  assert.equal(matchStayType(c.type, DEFAULT_STAY_TYPES), "Stellplatz");
});

test("JSON-LD geht vor, Bewertung wird auf 5 umgerechnet", () => {
  const c = extractSite(page({
    url: "https://www.campercontact.com/de/vereinigtes-koenigreich/highland/fort-william/12345/glen-nevis",
    jsonLd: [JSON.stringify({ "@context": "https://schema.org", "@graph": [{ "@type": "Campground", name: "Glen Nevis", geo: { latitude: "56.80", longitude: "-5.07" }, aggregateRating: { ratingValue: 8, bestRating: 10, reviewCount: 120 }, address: { streetAddress: "Glen Nevis", addressLocality: "Fort William" } }] })],
    links: ["https://maps.google.com/?q=1.111,2.222"],
  }));
  assert.equal(c.portal, "campercontact");
  assert.equal(c.id, "12345");
  assert.equal(c.name, "Glen Nevis");
  assert.deepEqual([c.lat, c.lon, c.coordFrom], [56.8, -5.07, "json-ld"]);
  assert.equal(c.rating, 4);
  assert.equal(c.reviewCount, 120);
  assert.equal(c.address, "Glen Nevis, Fort William");
  assert.equal(matchStayType(c.type, DEFAULT_STAY_TYPES), "Campingplatz");
});

test("Koordinaten aus Text: beschriftet, Grad/Minuten, Paar; park4night-ID aus dem Pfad", () => {
  const a = extractSite(page({ url: "https://park4night.com/de/place/98765", text: "GPS\nLatitude: 57.1234\nLongitude: -5.4321" }));
  assert.equal(a.portal, "park4night");
  assert.equal(a.id, "98765");
  assert.deepEqual([a.lat, a.lon], [57.1234, -5.4321]);
  const b = extractSite(page({ text: "Position N 57° 30.000' W 5° 15.000'" }));
  assert.deepEqual([b.lat, b.lon], [57.5, -5.25]);
  const c = extractSite(page({ text: "Koordinaten: 48°08'00\"N 11°34'30\"E" }));
  assert.ok(Math.abs(c.lat! - 48.13333) < 1e-4 && Math.abs(c.lon! - 11.575) < 1e-4);
  const d = extractSite(page({ text: "Preis 12.50 €\nGPS: 47.12345, 10.98765" }));
  assert.deepEqual([d.lat, d.lon], [47.12345, 10.98765]);
  const e = extractSite(page({ text: "nichts", scripts: "var map = L.map('m').setView([45.5123, 6.1234], 13);" }));
  assert.deepEqual([e.lat, e.lon, e.coordFrom], [45.5123, 6.1234, "karte"]);
});

test("Markierung: keine Seiten-Metadaten, Name aus der ersten Zeile", () => {
  const c = extractSite(page({
    selected: true, meta: { "og:title": "Karte aller Plätze", "geo.position": "1.5;2.5" },
    text: "Loch Ness Shores\n57.2345, -4.5678\nToilets\nShowers",
  }));
  assert.equal(c.name, "Loch Ness Shores");
  assert.deepEqual([c.lat, c.lon], [57.2345, -4.5678]);
  assert.equal(c.amenities.shower, true);
  assert.equal(c.selected, true);
});

test("extractSite und collectPage sind eigenständig (laufen als Quelltext im Lesezeichen)", () => {
  const f = new Function(`var __name=(f)=>f; return (${extractSite.toString()})`)() as typeof extractSite;
  assert.equal(f(page({ text: "GPS: 47.12345, 10.98765" })).lat, 47.12345);
  new Function(`var __name=(f)=>f; return (${collectPage.toString()})`)();
  const code = bookmarkletCode("http://localhost:5173/", "tok");
  assert.ok(code.startsWith("javascript:"));
  const js = decodeURIComponent(code.slice("javascript:".length));
  new Function(js); // Syntax prüfen
  assert.ok(js.includes('"http://localhost:5173"') && js.includes("/api/inbox") && js.includes("#uebernehmen="));
});

test("Adress-Anker hin und zurück, auch mit Umlauten", () => {
  const c = extractSite(page({ text: "Stellplatz Müritz – Ärger\nGPS: 53.4, 12.7" , h1: "Stellplatz Müritz" }));
  const back = captureFromHash(`#uebernehmen=${encodeCapture(c)}`);
  assert.deepEqual(back, c);
  assert.equal(captureFromHash("#foo"), null);
  assert.throws(() => captureFromHash("#uebernehmen=AAAA"));
});

test("Platzfelder, Dubletten und Ergänzen", () => {
  let b = bundle();
  const c: SiteCapture = {
    v: 1, portal: "searchforsites", id: "12345", url: "https://www.searchforsites.co.uk/sites.php?id=12345", name: "Glencoe Aire",
    lat: 56.6271, lon: -4.8381, price: "£15", type: "Aire", amenities: { power: true, water: true, disposal: null, wc: null, shower: false }, dogs: "ja",
    address: "Glencoe",
  };
  const f = captureStayFields(b, c);
  assert.equal(f.type, "Stellplatz");
  assert.deepEqual(f.source, { kind: "searchforsites", id: "12345", url: c.url });
  assert.equal(f.note, "Adresse: Glencoe");
  const s = newStay(b, f, "test");
  assert.equal(findDuplicate(b, c), undefined);
  b = applyChanges(b, [{ op: "put", kind: "stays", item: s }]);
  assert.equal(findDuplicate(b, c)?.id, s.id);
  // anderer Link, aber 20 m daneben: auch Dublette
  assert.equal(findDuplicate(b, { ...c, id: undefined, url: "https://example.org/x", name: "Irgendwas", lat: 56.6272 })?.id, s.id);
  // weit weg und anders: keine
  assert.equal(findDuplicate(b, { ...c, id: "9", url: "https://example.org/y", lat: 57 }), undefined);

  const own = { ...s, source: { kind: "eigene" as const }, price: undefined, amenities: { power: null, water: false, disposal: null, wc: null, shower: null } };
  const p = captureMergePatch(own, c);
  assert.deepEqual(p.source, { kind: "searchforsites", id: "12345", url: c.url });
  assert.equal(p.price, "£15");
  assert.deepEqual(p.amenities, { power: true, water: false, disposal: null, wc: null, shower: false });
  assert.equal(p.links, undefined);
});

test("Eingangskorb: Token, Ablegen, Liste, CORS nur für Portale, Löschen", async () => {
  const dir = await mkdtemp(join(tmpdir(), "inbox-"));
  const inbox = new CaptureInbox(dir);
  const h = inboxHandler(inbox);
  const srv = createServer((req, res) => {
    req.url = req.url!.replace(/^\/api\/inbox/, "") || "/";
    void h(req, res);
  });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  const port = (srv.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}/api/inbox`;
  try {
    const token = (await (await fetch(`${base}/token`)).json()).token as string;
    assert.ok(token.length >= 20);
    assert.equal(token, await inbox.token());
    const cap = extractSite(page({ text: "GPS: 47.12345, 10.98765", h1: "Test" }));
    // ohne Token
    assert.equal((await fetch(base, { method: "POST", body: JSON.stringify(cap) })).status, 401);
    // fremde Herkunft darf das Token nicht lesen
    assert.equal((await fetch(`${base}/token`, { headers: { Origin: "https://evil.example" } })).status, 403);
    // Vorabanfrage eines Portals
    const pre = await fetch(base, { method: "OPTIONS", headers: { Origin: "https://www.searchforsites.co.uk", "Access-Control-Request-Private-Network": "true" } });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get("access-control-allow-origin"), "https://www.searchforsites.co.uk");
    assert.equal(pre.headers.get("access-control-allow-private-network"), "true");
    assert.equal((await fetch(base, { method: "OPTIONS", headers: { Origin: "https://evil.example" } })).status, 403);
    // ablegen, zweimal derselbe Platz ergibt einen Eintrag
    for (let i = 0; i < 2; i++) {
      const r = await fetch(base, { method: "POST", headers: { "X-Trippa-Token": token, Origin: "https://www.searchforsites.co.uk" }, body: JSON.stringify(cap) });
      assert.equal(r.status, 200);
    }
    assert.equal((await fetch(base, { method: "POST", headers: { "X-Trippa-Token": token }, body: "{\"v\":2}" })).status, 422);
    const list = await (await fetch(base)).json();
    assert.equal(list.length, 1);
    assert.equal(list[0].capture.name, "Test");
    // Erweiterung darf das Token holen
    assert.equal((await fetch(`${base}/token`, { headers: { Origin: "chrome-extension://abc" } })).status, 200);
    // Liste nicht für Portale lesbar
    assert.equal((await fetch(base, { headers: { Origin: "https://www.searchforsites.co.uk" } })).status, 403);
    assert.equal((await fetch(`${base}/${list[0].id}`, { method: "DELETE" })).status, 200);
    assert.equal((await (await fetch(base)).json()).length, 0);
  } finally {
    srv.close();
    await rm(dir, { recursive: true, force: true });
  }
});
