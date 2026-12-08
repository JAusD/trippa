import { z } from "zod";
import { SourceKind, Stay, type TripBundle } from "./schema.js";
import type { CategoryDef } from "./categories.js";
import { distanceKm } from "./geo.js";

/**
 * Plätze aus Stellplatz-Portalen (Searchforsites, Campercontact, park4night, PiNCAMP) mit einem Klick übernehmen.
 *
 * Ablauf: Ein Lesezeichen („Bookmarklet“) läuft im eigenen, dort eingeloggten Browser auf der gerade offenen
 * Platzseite. `collectPage` sammelt, was die Seite zeigt, `extractSite` liest daraus Name, Position, Preis,
 * Ausstattung und Link, und das Lesezeichen öffnet Trippa mit `#uebernehmen=<Daten>`. Trippa zeigt das
 * vorausgefüllte Formular, man wählt Reise und Nacht und speichert. Trippa sieht dabei keine Zugangsdaten,
 * fragt kein Portal selbst ab und übernimmt keine Beschreibungstexte oder Fotos, nur Planungsmerkmale.
 *
 * `collectPage` und `extractSite` werden als Quelltext in das Lesezeichen geschrieben (`Function.toString`).
 * Sie dürfen deshalb nichts von außerhalb ihres eigenen Rumpfs benutzen (keine Importe, keine Modulkonstanten).
 * Ein neues Portal: Erkennung in `portalOf` (innerhalb von `extractSite`) und, wenn nötig, eine eigene ID-Regel.
 */

/** Was das Lesezeichen von der Seite einsammelt. */
export interface CapturePage {
  url: string;
  title: string;
  /** Sichtbarer Text (innerText) der Seite oder der Markierung. */
  text: string;
  h1?: string;
  /** Inhalte von <script type="application/ld+json">. */
  jsonLd: string[];
  /** <meta property|name> → content */
  meta: Record<string, string>;
  /** Ziele von Links und eingebetteten Karten (href, src). */
  links: string[];
  /** Koordinaten aus data-lat/data-lng-Attributen als "lat,lon". */
  attrs: string[];
  /** Inhalt eingebetteter Skripte (gekürzt), für Kartenmarker. */
  scripts: string;
  /** true: nur der markierte Bereich wurde gelesen. */
  selected?: boolean;
}

export const CapturePortal = z.enum(["searchforsites", "campercontact", "park4night", "pincamp", "andere"]);
export type CapturePortal = z.infer<typeof CapturePortal>;

const tri = z.boolean().nullable();
/** Ergebnis des Auslesens, so wie es über die Adresse an Trippa geht. */
export const SiteCapture = z.object({
  v: z.literal(1),
  portal: CapturePortal,
  id: z.string().max(40).optional(),
  url: z.string().max(2000),
  name: z.string().max(200),
  lat: z.number().min(-90).max(90).optional(),
  lon: z.number().min(-180).max(180).optional(),
  /** woher die Position stammt, z. B. "json-ld", "link", "text" */
  coordFrom: z.string().max(20).optional(),
  address: z.string().max(300).optional(),
  price: z.string().max(120).optional(),
  /** Platzart, wie das Portal sie nennt */
  type: z.string().max(80).optional(),
  amenities: z.object({ power: tri, water: tri, disposal: tri, wc: tri, shower: tri }),
  dogs: z.enum(["ja", "nein", "unklar"]),
  rating: z.number().min(0).max(5).optional(),
  reviewCount: z.number().int().nonnegative().optional(),
  selected: z.boolean().optional(),
});
export type SiteCapture = z.infer<typeof SiteCapture>;

/** Liest Name, Position, Preis, Ausstattung usw. aus einer eingesammelten Seite. Eigenständig (siehe oben). */
export function extractSite(p: CapturePage): SiteCapture {
  const num = (s: unknown) => {
    const n = typeof s === "number" ? s : Number(String(s ?? "").trim().replace(",", "."));
    return Number.isFinite(n) ? n : undefined;
  };
  const okPos = (la?: number, lo?: number) =>
    la != null && lo != null && Math.abs(la) <= 90 && Math.abs(lo) <= 180 && !(la === 0 && lo === 0);
  const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);
  const squash = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim();

  // ---------- Portal und ID aus der Adresse ----------
  let host = "", path = "", query = "";
  try { const u = new URL(p.url); host = u.hostname.toLowerCase(); path = u.pathname; query = u.search; } catch { /* keine gültige Adresse */ }
  const portal: SiteCapture["portal"] = /searchforsites/.test(host) ? "searchforsites"
    : /campercontact/.test(host) ? "campercontact"
    : /park4night/.test(host) ? "park4night"
    : /pincamp/.test(host) ? "pincamp" : "andere";
  let id: string | undefined;
  if (portal === "park4night") id = path.match(/\/(?:place|lieu|platz)\/(\d+)/)?.[1];
  if (!id) id = query.match(/[?&](?:id|siteid|site_id|site|sid|place|poi)=(\d+)/i)?.[1];
  if (!id) {
    const nums = path.match(/\d{3,}/g);
    if (nums) id = nums[nums.length - 1];
  }

  // ---------- JSON-LD ----------
  type Ld = Record<string, unknown>;
  const lds: Ld[] = [];
  const walk = (x: unknown) => {
    if (Array.isArray(x)) { x.forEach(walk); return; }
    if (x && typeof x === "object") {
      lds.push(x as Ld);
      const g = (x as Ld)["@graph"];
      if (g) walk(g);
    }
  };
  for (const s of p.selected ? [] : p.jsonLd) { try { walk(JSON.parse(s)); } catch { /* kaputtes JSON-LD */ } }
  const ldPlace = lds.find((o) => o.geo || (o.latitude != null && o.longitude != null))
    ?? lds.find((o) => /Campground|Camp|Lodging|Place|LocalBusiness|Park/.test(String(o["@type"] ?? "")));

  // ---------- Position ----------
  let lat: number | undefined, lon: number | undefined, coordFrom: string | undefined;
  const take = (la?: number, lo?: number, from?: string) => {
    if (lat == null && okPos(la, lo)) { lat = la; lon = lo; coordFrom = from; }
  };
  if (ldPlace) {
    const g = (ldPlace.geo ?? ldPlace) as Ld;
    take(num(g.latitude), num(g.longitude), "json-ld");
  }
  const m = p.selected ? {} : p.meta;
  take(num(m["place:location:latitude"] ?? m["og:latitude"]), num(m["place:location:longitude"] ?? m["og:longitude"]), "meta");
  const gp = String(m["geo.position"] ?? m["ICBM"] ?? m["icbm"] ?? "").split(/[;,]/);
  if (gp.length === 2) take(num(gp[0]), num(gp[1]), "meta");
  const pair = (s: string) => {
    const r = s.match(/(-?\d{1,2}\.\d{3,})\s*(?:,|%2C|\s)\s*(-?\d{1,3}\.\d{3,})/i);
    return r ? [num(r[1]), num(r[2])] as const : undefined;
  };
  for (const l of p.links) {
    if (lat != null) break;
    if (!/google\.[a-z.]+\/maps|maps\.google|goo\.gl\/maps|maps\.apple|waze\.com|openstreetmap\.org|geo:|here\.com|bing\.com\/maps|daddr=|destination=/i.test(l)) continue;
    const key = l.match(/(?:[?&](?:q|query|ll|daddr|destination|center|mlat|sll|coordinates|to)=|@|geo:|#map=\d+\/)(-?\d{1,2}\.\d{3,})(?:,|%2C|\/)\s*(-?\d{1,3}\.\d{3,})/i);
    if (key) take(num(key[1]), num(key[2]), "link");
    else { const pr = pair(decodeURIComponent(l.replace(/%(?![0-9a-f]{2})/gi, ""))); if (pr) take(pr[0], pr[1], "link"); }
  }
  for (const a of p.attrs) { const [la, lo] = a.split(","); take(num(la), num(lo), "attribut"); }
  // Text: „Lat: 57.1 Long: -5.2“, „GPS 57.12345, -5.12345“, „N 57° 7.123' W 5° 7.123'“
  const text = p.text;
  const lab = text.match(/lat(?:itude)?\.?\s*[:=]?\s*(-?\d{1,2}[.,]\d{3,})[\s\S]{0,40}?(?:lng|lon|long|longitude)\.?\s*[:=]?\s*(-?\d{1,3}[.,]\d{3,})/i);
  if (lab) take(num(lab[1]), num(lab[2]), "text");
  const dms = (deg: string, min?: string, sec?: string) =>
    Number(deg) + (min ? Number(min.replace(",", ".")) / 60 : 0) + (sec ? Number(sec.replace(",", ".")) / 3600 : 0);
  const hemi = /([NS])\s*(\d{1,2})[°º\s]\s*(\d{1,2}(?:[.,]\d+)?)?['′\s]*(?:(\d{1,2}(?:[.,]\d+)?)["″]?)?\s*[,;/\s]\s*([EWO])\s*(\d{1,3})[°º\s]\s*(\d{1,2}(?:[.,]\d+)?)?['′\s]*(?:(\d{1,2}(?:[.,]\d+)?)["″]?)?/;
  const h1m = text.match(hemi);
  if (h1m && (h1m[3] || h1m[4])) {
    // „O“ steht im Deutschen für Ost, also positiv
    const la = (h1m[1] === "S" ? -1 : 1) * dms(h1m[2]!, h1m[3], h1m[4]);
    const lo = (h1m[5] === "W" ? -1 : 1) * dms(h1m[6]!, h1m[7], h1m[8]);
    take(la, lo, "text");
  }
  const post = /(\d{1,2})°\s*(\d{1,2}(?:[.,]\d+)?)['′]\s*(?:(\d{1,2}(?:[.,]\d+)?)["″])?\s*([NS])[\s,;/]+(\d{1,3})°\s*(\d{1,2}(?:[.,]\d+)?)['′]\s*(?:(\d{1,2}(?:[.,]\d+)?)["″])?\s*([EWO])/;
  const pm = text.match(post);
  if (pm) {
    const la = (pm[4] === "S" ? -1 : 1) * dms(pm[1]!, pm[2], pm[3]);
    const lo = (pm[8] === "W" ? -1 : 1) * dms(pm[5]!, pm[6], pm[7]);
    take(la, lo, "text");
  }
  const tp = pair(text);
  if (tp) take(tp[0], tp[1], "text");
  if (!p.selected && p.scripts) {
    const s = p.scripts;
    const ll = s.match(/(?:LatLng|latLng|setView|marker|center)\s*\(\s*\[?\s*(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})/);
    if (ll) take(num(ll[1]), num(ll[2]), "karte");
    const kv = s.match(/["']?lat(?:itude)?["']?\s*[:=]\s*["']?(-?\d{1,2}\.\d{3,})["']?\s*[,;]\s*["']?(?:lng|lon|long|longitude)["']?\s*[:=]\s*["']?(-?\d{1,3}\.\d{3,})/i);
    if (kv) take(num(kv[1]), num(kv[2]), "karte");
  }

  // ---------- Name ----------
  const portalWords = /searchforsites|campercontact|park4night|pincamp|adac|search for sites/i;
  const cleanTitle = (t: string) => {
    const parts = squash(t).split(/\s+[|·–—-]\s+|\s*\|\s*/).filter((x) => x && !portalWords.test(x));
    return parts[0] ?? "";
  };
  const firstLine = text.split(/\n/).map(squash).find((x) => x.length > 2 && x.length < 120) ?? "";
  const name = clip(squash(
    (ldPlace && typeof ldPlace.name === "string" ? ldPlace.name : "")
    || (p.selected ? "" : cleanTitle(m["og:title"] ?? ""))
    || p.h1
    || (p.selected ? firstLine : cleanTitle(p.title))
    || firstLine,
  ), 200) || "Neuer Platz";

  // ---------- Zeilen für Ausstattung, Preis, Typ ----------
  const lines = text.split(/\n|\r|\t|•|·/).map(squash).filter(Boolean);
  const short = lines.filter((l) => l.length <= 60);
  const neg = /^(?:no|not|kein|keine|nicht|geen|pas d|sans|ohne|✗|✘|×|❌)\b|\b(?:no|not available|nicht vorhanden|kein|keine|geen|pas de|sans|ohne)\s/i;
  const amen = (re: RegExp, not?: RegExp): boolean | null => {
    let v: boolean | null = null;
    for (const l of short) {
      if (!re.test(l) || (not && not.test(l))) continue;
      if (neg.test(l)) { if (v === null) v = false; } else return true;
    }
    return v;
  };
  const amenities = {
    power: amen(/electric|electricity|hook-?up|\behu\b|strom|elektri|électricité|electricite|stroom|corrente/i),
    water: amen(/\bwater\b|wasser|eau potable|\beau\b|drinkwater|acqua/i, /grey|gray|waste|black|grau|abwasser|afval|grises|usées|noires|disposal|entsorg|dump/i),
    disposal: amen(/chemical|elsan|cassette|grey water|gray water|waste water|\bdump|disposal|service point|entsorg|vidange|lozing|afvalwater|borne|chemie|grauwasser|abwasser/i),
    wc: amen(/toilet|\bwc\b|sanitär|sanitaires|sanitair|toilettes/i, /chemical|chemie|cassette|elsan|entsorg|disposal|vidange/i),
    shower: amen(/shower|dusche|douche|doccia/i),
  };
  const dogsYes = short.some((l) => /dogs?\s+(?:allowed|welcome|ok)|pets?\s+(?:allowed|welcome)|hunde?\s+(?:erlaubt|willkommen)|chiens?\s+(?:admis|acceptés|autorisés)|honden\s+toegestaan|haustiere\s+erlaubt/i.test(l) && !neg.test(l));
  const dogsNo = short.some((l) => /no\s+(?:dogs|pets)|dogs?\s+not\s+allowed|keine\s+hunde|hunde?\s+(?:nicht|verboten)|chiens?\s+(?:interdits|non)|geen\s+honden|haustiere\s+nicht/i.test(l));
  const dogs: SiteCapture["dogs"] = dogsNo ? "nein" : dogsYes ? "ja" : "unklar";

  const priceLine = lines.find((l) => l.length <= 100 && (/(?:£|€|\bEUR\b|\bGBP\b|\bCHF\b|\bkr\b)\s?\d|\d+(?:[.,]\d{1,2})?\s?(?:€|£|EUR|GBP|CHF)/.test(l)))
    ?? lines.find((l) => l.length <= 60 && /\b(?:price|cost|preis|tarif|prix|prijs)\b/i.test(l) && /\b(?:free|gratis|kostenlos|gratuit|donation|spende)\b/i.test(l));
  const ldPrice = ldPlace && (ldPlace.priceRange || (ldPlace.offers as Ld | undefined)?.price);
  const unlabel = (l: string) => l.replace(/^(?:price|prices|cost|preis|preise|tarif|tarife|prix|prijs)\s*:\s*/i, "");
  const price = ldPrice ? clip(squash(ldPrice), 120) : priceLine ? clip(unlabel(priceLine), 120) : undefined;

  const ldType = ldPlace ? squash(Array.isArray(ldPlace["@type"]) ? (ldPlace["@type"] as unknown[]).join(" ") : ldPlace["@type"]) : "";
  const typeRe = /\b(?:aire|stellplatz|wohnmobilstellplatz|camperplaats|motorhome (?:stop|parking|aire)|campsite|camp ?site|camping(?:platz)?|caravan park|holiday park|farm|bauernhof|ferme|\bCL\b|\bCS\b|certificated|pub|wild ?camp|freistehen|nature|car park|parking|parkplatz|camperstop|aire de service)\b/i;
  const labeled = short.map((l) => l.match(/^(?:type|site type|typ|platzart|art|category|kategorie|catégorie|soort)\s*:\s*(.+)$/i)?.[1]).find(Boolean);
  const typeLine = labeled ?? short.slice(0, 80).find((l) => l.length <= 50 && l !== name && typeRe.test(l));
  const type = clip(squash(/Campground/i.test(ldType) ? "Campground" : typeLine ?? ""), 80) || undefined;

  // ---------- Adresse, Bewertung ----------
  let address: string | undefined;
  const ldAddr = ldPlace?.address as Ld | string | undefined;
  if (typeof ldAddr === "string") address = squash(ldAddr);
  else if (ldAddr && typeof ldAddr === "object") {
    address = [ldAddr.streetAddress, ldAddr.postalCode, ldAddr.addressLocality, ldAddr.addressCountry]
      .map((x) => squash(typeof x === "object" && x ? (x as Ld).name : x)).filter(Boolean).join(", ");
  }
  if (!address) {
    const i = lines.findIndex((l) => /^(?:address|adresse|adres|anschrift|indirizzo)\s*:?\s*$/i.test(l));
    const inline = lines.map((l) => l.match(/^(?:address|adresse|adres|anschrift|indirizzo)\s*:\s*(.{5,})$/i)?.[1]).find(Boolean);
    address = inline ?? (i >= 0 ? lines[i + 1] : undefined);
  }
  address = address ? clip(address, 300) : undefined;

  let rating: number | undefined, reviewCount: number | undefined;
  const agg = (ldPlace?.aggregateRating ?? lds.find((o) => o["@type"] === "AggregateRating")) as Ld | undefined;
  if (agg) {
    const best = num(agg.bestRating) ?? 5;
    const r = num(agg.ratingValue);
    if (r != null && best > 0) rating = Math.round((r / best) * 5 * 10) / 10;
    const c = num(agg.reviewCount ?? agg.ratingCount);
    if (c != null) reviewCount = Math.round(c);
  }

  const out: SiteCapture = {
    v: 1, portal, url: clip(p.url, 2000), name, amenities, dogs,
    ...(id ? { id } : {}),
    ...(lat != null && lon != null ? { lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6, coordFrom } : {}),
    ...(address ? { address } : {}),
    ...(price ? { price } : {}),
    ...(type ? { type } : {}),
    ...(rating != null && rating <= 5 ? { rating } : {}),
    ...(reviewCount != null ? { reviewCount } : {}),
    ...(p.selected ? { selected: true } : {}),
  };
  return out;
}

/** Sammelt im Browser die Seite (oder die Markierung) ein. Eigenständig (siehe oben); läuft nur im Lesezeichen. */
export function collectPage(): CapturePage {
  const d = document;
  const sel = window.getSelection ? window.getSelection() : null;
  let root: Element = d.body;
  let selected = false;
  if (sel && sel.rangeCount && String(sel).trim().length > 10) {
    let n: Node | null = sel.getRangeAt(0).commonAncestorContainer;
    if (n && n.nodeType !== 1) n = n.parentElement;
    if (n) { root = n as Element; selected = true; }
  }
  const meta: Record<string, string> = {};
  d.querySelectorAll("meta[property],meta[name]").forEach((el) => {
    const k = el.getAttribute("property") || el.getAttribute("name");
    const v = el.getAttribute("content");
    if (k && v && !meta[k]) meta[k] = v;
  });
  const links: string[] = [];
  root.querySelectorAll("a[href],iframe[src],area[href]").forEach((el) => {
    const v = (el as HTMLAnchorElement).href || (el as HTMLIFrameElement).src;
    if (v && links.length < 800) links.push(String(v));
  });
  const attrs: string[] = [];
  const pick = (el: Element, names: string[]) => { for (const n of names) { const v = el.getAttribute(n); if (v) return v; } return ""; };
  const latNames = ["data-lat", "data-latitude", "data-gps-lat"], lonNames = ["data-lng", "data-lon", "data-long", "data-longitude", "data-gps-lng"];
  root.querySelectorAll("[data-lat],[data-latitude],[data-gps-lat]").forEach((el) => {
    const la = pick(el, latNames), lo = pick(el, lonNames);
    if (la && lo && attrs.length < 20) attrs.push(`${la},${lo}`);
  });
  let scripts = "";
  if (!selected) {
    d.querySelectorAll("script:not([src])").forEach((s) => {
      if (scripts.length < 300000 && (s.getAttribute("type") ?? "").indexOf("ld+json") < 0) scripts += (s.textContent ?? "") + "\n";
    });
  }
  const h1 = root.querySelector("h1") ?? (selected ? null : d.querySelector("h1"));
  return {
    url: location.href,
    title: d.title,
    text: ((root as HTMLElement).innerText ?? root.textContent ?? "").slice(0, 150000),
    h1: h1 ? (h1 as HTMLElement).innerText : undefined,
    jsonLd: Array.prototype.map.call(d.querySelectorAll('script[type="application/ld+json"]'), (s: Element) => s.textContent ?? "") as string[],
    meta, links, attrs, scripts: scripts.slice(0, 300000), selected,
  };
}

/** Präfix im Adress-Anker, unter dem Trippa einen übernommenen Platz erwartet. */
export const CAPTURE_HASH = "uebernehmen";

/** Kopfzeile mit dem Token des lokalen Eingangskorbs. */
export const INBOX_TOKEN_HEADER = "X-Trippa-Token";

/**
 * Quelltext des Lesezeichens für Trippa unter `appUrl`. Es schickt den Platz zuerst an den lokalen
 * Eingangskorb (`POST /api/inbox` mit Token); verbietet die Seite das (Content-Security-Policy), öffnet es
 * Trippa mit dem Platz im Adress-Anker.
 */
export function bookmarkletCode(appUrl: string, token?: string): string {
  const target = appUrl.replace(/\/+$/, "");
  // __name: manche Werkzeuge (esbuild mit keepNames, z. B. tsx) fügen Aufrufe davon in Funktionsquelltexte ein
  const body = `(function(){var __name=function(f){return f};var T=${JSON.stringify(target)},K=${JSON.stringify(token ?? "")};`
    + `function open(c){var j=JSON.stringify(c);`
    + `var b=btoa(unescape(encodeURIComponent(j))).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');`
    + `var w=window.open(T+'/#${CAPTURE_HASH}='+b,'trippa');if(!w)alert('Trippa: Bitte Pop-ups für diese Seite erlauben.');}`
    + `function toast(t){var d=document.createElement('div');d.textContent=t;d.setAttribute('style','position:fixed;z-index:2147483647;right:16px;bottom:16px;background:#1f7a45;color:#fff;padding:10px 14px;border-radius:8px;font:14px system-ui,sans-serif;box-shadow:0 2px 10px rgba(0,0,0,.3)');document.body.appendChild(d);setTimeout(function(){d.remove();},3500);}`
    + `try{var C=${collectPage.toString()};var E=${extractSite.toString()};var c=E(C());}`
    + `catch(e){alert('Trippa: Platz konnte nicht gelesen werden ('+(e&&e.message)+').');return;}`
    + `if(!K||!window.fetch){open(c);return;}`
    + `fetch(T+'/api/inbox',{method:'POST',headers:{'Content-Type':'application/json','${INBOX_TOKEN_HEADER}':K},body:JSON.stringify(c)})`
    + `.then(function(r){if(!r.ok)throw new Error(r.status);toast('An Trippa geschickt: '+c.name);})`
    + `.catch(function(){open(c);});})();`;
  return `javascript:${encodeURIComponent(body)}`;
}

/** Seiten, auf denen Script und Erweiterung den Knopf „Trippa“ zeigen. */
export const PORTAL_MATCHES = [
  "https://*.searchforsites.co.uk/*",
  "https://*.campercontact.com/*",
  "https://*.park4night.com/*",
  "https://*.pincamp.de/*",
  "https://*.pincamp.com/*",
];

/**
 * Tampermonkey-Script: Knopf „➜ Trippa“ unten rechts auf den Portalseiten, dazu ein Eintrag im Tampermonkey-Menü.
 * Schickt den Platz über GM_xmlhttpRequest an den Eingangskorb; das Token kommt mit (`token`) oder wird
 * von Trippa geholt. Ohne laufendes Trippa erscheint ein Hinweis.
 */
export function userscriptCode(appUrl = "http://localhost:5173", token?: string): string {
  const target = appUrl.replace(/\/+$/, "");
  const host = (() => { try { return new URL(target).hostname; } catch { return "localhost"; } })();
  const connect = [...new Set([host, "localhost", "127.0.0.1"])].map((h) => `// @connect      ${h}`).join("\n");
  return `// ==UserScript==
// @name         Trippa: Platz übernehmen
// @namespace    https://github.com/jausd/trippa
// @version      1
// @description  Schickt den gerade offenen Platz (Searchforsites, Campercontact, park4night, PiNCAMP) an das lokale Trippa.
${PORTAL_MATCHES.map((m) => `// @match        ${m}`).join("\n")}
// @grant        GM_xmlhttpRequest
// @grant        GM_registerMenuCommand
${connect}
// @noframes
// ==/UserScript==
// Erzeugt aus shared/src/site-capture.ts (npm run browser:build). Nicht von Hand ändern.
(function () {
  "use strict";
  var __name = function (f) { return f; };
  var TRIPPA = ${JSON.stringify(target)};
  var token = ${JSON.stringify(token ?? "")};
  var collectPage = ${collectPage.toString()};
  var extractSite = ${extractSite.toString()};
  function toast(text, bad) {
    var d = document.createElement("div");
    d.textContent = text;
    d.setAttribute("style", "position:fixed;z-index:2147483647;right:16px;bottom:64px;max-width:360px;background:" + (bad ? "#a23b3b" : "#1f7a45") + ";color:#fff;padding:10px 14px;border-radius:8px;font:14px system-ui,sans-serif;box-shadow:0 2px 10px rgba(0,0,0,.3)");
    document.body.appendChild(d);
    setTimeout(function () { d.remove(); }, bad ? 7000 : 3500);
  }
  function req(method, path, body, headers) {
    return new Promise(function (ok, fail) {
      GM_xmlhttpRequest({
        method: method, url: TRIPPA + path, data: body, headers: headers || {}, timeout: 8000,
        onload: function (r) { var j = null; try { j = JSON.parse(r.responseText); } catch (e) { /* leer */ } if (r.status >= 200 && r.status < 300) ok(j); else fail(new Error((j && j.error) || ("Fehler " + r.status))); },
        onerror: function () { fail(new Error("Trippa nicht erreichbar. Läuft npm run app?")); },
        ontimeout: function () { fail(new Error("Trippa antwortet nicht.")); },
      });
    });
  }
  function getToken() {
    return token ? Promise.resolve(token) : req("GET", "/api/inbox/token").then(function (j) { token = j.token; return token; });
  }
  function send() {
    var c;
    try { c = extractSite(collectPage()); } catch (e) { toast("Trippa: Platz konnte nicht gelesen werden (" + e.message + ").", true); return; }
    getToken()
      .then(function (t) { return req("POST", "/api/inbox", JSON.stringify(c), { "Content-Type": "application/json", "${INBOX_TOKEN_HEADER}": t }); })
      .then(function () { toast("An Trippa geschickt: " + c.name + (c.lat == null ? " (ohne Position, bitte in Trippa setzen)" : "")); })
      .catch(function (e) { toast("Trippa: " + e.message, true); });
  }
  GM_registerMenuCommand("Platz an Trippa schicken", send);
  if (/${PORTAL_MATCHES.map((m) => m.replace("https://*.", "").replace("/*", "").replace(/\./g, "\\.")).join("|")}/.test(location.hostname)) {
    var b = document.createElement("button");
    b.type = "button";
    b.textContent = "\u279C Trippa";
    b.title = "Diesen Platz an Trippa schicken (Tipp: erst den Eintrag markieren, wenn die Seite viele Plätze zeigt)";
    b.setAttribute("style", "position:fixed;z-index:2147483646;right:16px;bottom:16px;background:#2c68cf;color:#fff;border:0;border-radius:20px;padding:8px 14px;font:600 14px system-ui,sans-serif;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.3)");
    b.addEventListener("mousedown", function (e) { e.preventDefault(); }); // Markierung behalten
    b.addEventListener("click", send);
    document.body.appendChild(b);
  }
})();
`;
}

/** Inhalt von capture.js der Browser-Erweiterung: eine eigenständige Funktion, die im Tab läuft. */
export function extensionCaptureJs(): string {
  return `// Erzeugt aus shared/src/site-capture.ts (npm run browser:build). Nicht von Hand ändern.
// Läuft über chrome.scripting.executeScript im Tab; muss deshalb ohne äußere Namen auskommen.
function trippaCapture() {
  var __name = function (f) { return f; };
  var collectPage = ${collectPage.toString()};
  var extractSite = ${extractSite.toString()};
  return extractSite(collectPage());
}
`;
}

/* ---------- in Trippa ---------- */

function b64urlToText(s: string): string {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function encodeCapture(c: SiteCapture): string {
  const bytes = new TextEncoder().encode(JSON.stringify(c));
  let bin = "";
  bytes.forEach((x) => (bin += String.fromCharCode(x)));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Liest einen übernommenen Platz aus dem Adress-Anker (`#uebernehmen=…`); null, wenn keiner drin ist. Wirft bei kaputten Daten. */
export function captureFromHash(hash: string): SiteCapture | null {
  const m = hash.match(new RegExp(`^#?${CAPTURE_HASH}=([A-Za-z0-9_-]+)`));
  if (!m) return null;
  return SiteCapture.parse(JSON.parse(b64urlToText(m[1]!)));
}

export const PORTAL_LABEL: Record<CapturePortal, string> = {
  searchforsites: "Searchforsites", campercontact: "Campercontact", park4night: "Park4Night", pincamp: "PiNCAMP", andere: "Webseite",
};

/** Platzart des Portals → Platztyp der Reise (nur Typen, die die Reise kennt). */
export function matchStayType(raw: string | undefined, types: CategoryDef[]): string | undefined {
  const t = (raw ?? "").toLowerCase();
  const has = (k: string) => types.some((x) => x.key === k) ? k : undefined;
  const rules: [RegExp, string][] = [
    [/pub/, "Pub-Stellplatz"],
    [/\bcl\b|\bcs\b|certificated|farm|bauernhof|ferme|boerderij|small site|kleinplatz/, "Bauernhof/Kleinplatz"],
    [/wild|freisteh|nature|natur/, "Freistehen (Natur)"],
    [/campground|campsite|camp ?site|camping|caravan park|holiday park/, "Campingplatz"],
    [/aire|stellplatz|camperplaats|motorhome|camperstop|sosta/, "Stellplatz"],
    [/car park|parking|parkplatz/, "Parkplatz"],
  ];
  for (const [re, k] of rules) if (re.test(t) && has(k)) return k;
  return undefined;
}

/** Schon eingetragener Platz zu einem übernommenen: gleiche Portal-ID, gleicher Link oder sehr nah mit ähnlichem Namen. */
export function findDuplicate(b: TripBundle, c: SiteCapture): Stay | undefined {
  const kind = captureSourceKind(c);
  const norm = (u: string) => u.replace(/^https?:\/\/(www\.)?/, "").replace(/[?#].*$/, "").replace(/\/+$/, "").toLowerCase();
  const word = (s: string) => s.toLowerCase().replace(/[^a-z0-9äöüß]+/g, " ").trim();
  return b.stays.find((s) => c.id && s.source.kind === kind && s.source.id === c.id)
    ?? b.stays.find((s) => (s.source.url && norm(s.source.url) === norm(c.url)) || s.links.some((l) => norm(l.url) === norm(c.url)))
    ?? (c.lat != null && c.lon != null
      ? b.stays.find((s) => {
        if (distanceKm(s.lat, s.lon, c.lat!, c.lon!) > 0.15) return false;
        const a = word(s.name), z = word(c.name);
        return a === z || a.includes(z) || z.includes(a) || distanceKm(s.lat, s.lon, c.lat!, c.lon!) < 0.03;
      })
      : undefined);
}

export function captureSourceKind(c: SiteCapture): SourceKind {
  return c.portal === "andere" ? "andere" : c.portal;
}

/** Felder für einen neuen Platz (ohne id/updatedAt/updatedBy). Nur Planungsmerkmale, keine Beschreibungstexte. */
export function captureStayFields(b: TripBundle, c: SiteCapture): Record<string, unknown> {
  const kind = captureSourceKind(c);
  const url = kind === "park4night" && c.id ? `https://park4night.com/de/place/${c.id}` : c.url;
  return {
    name: c.name,
    ...(c.lat != null && c.lon != null ? { lat: c.lat, lon: c.lon } : {}),
    type: matchStayType(c.type, b.trip.stayTypes) ?? b.trip.stayTypes[0]?.key ?? "Stellplatz",
    source: { kind, ...(c.id ? { id: c.id } : {}), ...(/^https?:\/\//.test(url) ? { url } : {}) },
    amenities: c.amenities,
    dogs: c.dogs,
    ...(c.price ? { price: c.price } : {}),
    ...(c.rating != null ? { sourceRating: c.rating } : {}),
    ...(c.reviewCount != null ? { sourceReviewCount: c.reviewCount } : {}),
    ...(c.address ? { note: `Adresse: ${c.address}` } : {}),
    verified: "quelle",
  };
}

/**
 * Ergänzt einen vorhandenen Platz um das, was ihm fehlt (Quelle, Link, Preis, unbekannte Ausstattung, Bewertung).
 * Eigene Angaben bleiben, wie sie sind. Ergebnis ist ein Patch für `patchItem`.
 */
export function captureMergePatch(s: Stay, c: SiteCapture): Record<string, unknown> {
  const kind = captureSourceKind(c);
  const p: Record<string, unknown> = {};
  if (s.source.kind === "eigene" || s.source.kind === "andere" && kind !== "andere") {
    if (!s.source.id && !s.source.url) p.source = { kind, ...(c.id ? { id: c.id } : {}), url: c.url };
  }
  const known = new Set([s.source.url, ...s.links.map((l) => l.url)]);
  if (!known.has(c.url) && !(p.source as { url?: string } | undefined)?.url) p.links = [...s.links, { label: PORTAL_LABEL[c.portal], url: c.url }];
  if (!s.price && c.price) p.price = c.price;
  const am = { ...s.amenities };
  let changed = false;
  for (const k of Object.keys(am) as (keyof typeof am)[]) if (am[k] === null && c.amenities[k] !== null) { am[k] = c.amenities[k]; changed = true; }
  if (changed) p.amenities = am;
  if (s.dogs === "unklar" && c.dogs !== "unklar") p.dogs = c.dogs;
  if (s.sourceRating == null && c.rating != null) p.sourceRating = c.rating;
  if (s.sourceReviewCount == null && c.reviewCount != null) p.sourceReviewCount = c.reviewCount;
  return p;
}
