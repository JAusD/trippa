import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { Poi, Stage, Stay, Trip } from "@trippa/shared";
import { extractLiteral, parseSchottland } from "../src/schottland-parser.js";

const html = `<script>const LAND={"A":"M0"}, DAYS=[{"n":1,"date":"So 16.05.","title":"A → B","km":95,"h":"1:45","route":[[54,-1],[54.2,-1.1]],
"stay":{"name":"Testplatz","lat":54.2,"lon":-1.1,"flag":null,"url":"https://park4night.com/en/place/11","info":"Hunde an der Leine","links":[["park4night","https://park4night.com/en/place/11"]]},
"hl":[{"name":"Burg X Castle","lat":54.1,"lon":-1.0,"dog":"ja","note":"schön","links":[]},{"name":"Neuer Ort","lat":54.15,"lon":-1.05,"dog":"teils","note":"","links":[]}]}], PR={"k":1}, POIS=[{"name":"Burg X","lat":54.1005,"lon":-1.0,"art":["Castle"],"prio":"Must","region":"R","route":"Tag 1","dog":"ja","note":"text mit \\"Zitat\\" ]","url":null,"links":[]}];
const SLEEP=[{"id":11,"name":"Testplatz ","lat":54.2,"lon":-1.1,"region":"R","typ":"Stellplatz","stars":4.5,"rev":10,"strom":true,"wasser":false,"ent":true,"wc":false,"dusche":false,"hund":false,"note":"","chk":"p4n","member":null,"warn":"eng","wshort":"eng","links":[]}];</script>`;

test("extractLiteral beachtet Klammern in Strings", () => {
  const pois = extractLiteral(html, "POIS") as any[];
  assert.equal(pois[0].note, 'text mit "Zitat" ]');
});

test("parseSchottland erzeugt gültige, verknüpfte Daten", () => {
  const b = parseSchottland(html, { by: "test", now: "2026-12-06T00:00:00Z" });
  Trip.parse(b.trip);
  b.stages.forEach((s) => Stage.parse(s));
  b.stays.forEach((s) => Stay.parse(s));
  b.pois.forEach((p) => Poi.parse(p));
  assert.equal(b.stages[0]!.date, "2027-05-16");
  assert.equal(b.stages[0]!.stayId, "p4n-11");
  const stay = b.stays.find((s) => s.id === "p4n-11")!;
  assert.equal(stay.name, "Testplatz");
  assert.equal(stay.amenities.power, true);
  assert.equal(stay.dogs, "unklar");
  assert.equal(stay.verified, "web");
  // Highlight in 1,5 km Nähe wird dem vorhandenen POI zugeordnet, das andere neu angelegt
  assert.equal(b.pois.length, 2);
  assert.deepEqual(b.stages[0]!.poiIds.sort(), ["burg-x", "neuer-ort"]);
});

const real = process.env.SCHOTTLAND_HTML;
test("Import der echten Schottland-Karte", { skip: !real || !existsSync(real) }, () => {
  const b = parseSchottland(readFileSync(real!, "utf8"), { by: "test" });
  assert.equal(b.stages.length, 15);
  assert.ok(b.pois.length > 60);
  assert.ok(b.stays.length > 100);
  for (const s of b.stages.filter((s) => s.day < 15)) assert.ok(s.stayId, `Tag ${s.day} ohne Nachtplatz`);
});
