// ==UserScript==
// @name         Trippa: Platz übernehmen
// @namespace    https://github.com/jausd/trippa
// @version      1
// @description  Schickt den gerade offenen Platz (Searchforsites, Campercontact, park4night, PiNCAMP) an das lokale Trippa.
// @match        https://*.searchforsites.co.uk/*
// @match        https://*.campercontact.com/*
// @match        https://*.park4night.com/*
// @match        https://*.pincamp.de/*
// @match        https://*.pincamp.com/*
// @grant        GM_xmlhttpRequest
// @grant        GM_registerMenuCommand
// @connect      localhost
// @connect      127.0.0.1
// @noframes
// ==/UserScript==
// Erzeugt aus shared/src/site-capture.ts (npm run browser:build). Nicht von Hand ändern.
(function () {
  "use strict";
  var __name = function (f) { return f; };
  var TRIPPA = "http://localhost:5173";
  var token = "";
  var collectPage = function collectPage() {
    const d = document;
    const sel = window.getSelection ? window.getSelection() : null;
    let root = d.body;
    let selected = false;
    if (sel && sel.rangeCount && String(sel).trim().length > 10) {
        let n = sel.getRangeAt(0).commonAncestorContainer;
        if (n && n.nodeType !== 1)
            n = n.parentElement;
        if (n) {
            root = n;
            selected = true;
        }
    }
    const meta = {};
    d.querySelectorAll("meta[property],meta[name]").forEach((el) => {
        const k = el.getAttribute("property") || el.getAttribute("name");
        const v = el.getAttribute("content");
        if (k && v && !meta[k])
            meta[k] = v;
    });
    const links = [];
    root.querySelectorAll("a[href],iframe[src],area[href]").forEach((el) => {
        const v = el.href || el.src;
        if (v && links.length < 800)
            links.push(String(v));
    });
    const attrs = [];
    const pick = (el, names) => { for (const n of names) {
        const v = el.getAttribute(n);
        if (v)
            return v;
    } return ""; };
    const latNames = ["data-lat", "data-latitude", "data-gps-lat"], lonNames = ["data-lng", "data-lon", "data-long", "data-longitude", "data-gps-lng"];
    root.querySelectorAll("[data-lat],[data-latitude],[data-gps-lat]").forEach((el) => {
        const la = pick(el, latNames), lo = pick(el, lonNames);
        if (la && lo && attrs.length < 20)
            attrs.push(`${la},${lo}`);
    });
    let scripts = "";
    if (!selected) {
        d.querySelectorAll("script:not([src])").forEach((s) => {
            if (scripts.length < 300000 && (s.getAttribute("type") ?? "").indexOf("ld+json") < 0)
                scripts += (s.textContent ?? "") + "\n";
        });
    }
    const h1 = root.querySelector("h1") ?? (selected ? null : d.querySelector("h1"));
    return {
        url: location.href,
        title: d.title,
        text: (root.innerText ?? root.textContent ?? "").slice(0, 150000),
        h1: h1 ? h1.innerText : undefined,
        jsonLd: Array.prototype.map.call(d.querySelectorAll('script[type="application/ld+json"]'), (s) => s.textContent ?? ""),
        meta, links, attrs, scripts: scripts.slice(0, 300000), selected,
    };
};
  var extractSite = function extractSite(p) {
    const num = (s) => {
        const n = typeof s === "number" ? s : Number(String(s ?? "").trim().replace(",", "."));
        return Number.isFinite(n) ? n : undefined;
    };
    const okPos = (la, lo) => la != null && lo != null && Math.abs(la) <= 90 && Math.abs(lo) <= 180 && !(la === 0 && lo === 0);
    const clip = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);
    const squash = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
    // ---------- Portal und ID aus der Adresse ----------
    let host = "", path = "", query = "";
    try {
        const u = new URL(p.url);
        host = u.hostname.toLowerCase();
        path = u.pathname;
        query = u.search;
    }
    catch { /* keine gültige Adresse */ }
    const portal = /searchforsites/.test(host) ? "searchforsites"
        : /campercontact/.test(host) ? "campercontact"
            : /park4night/.test(host) ? "park4night"
                : /pincamp/.test(host) ? "pincamp" : "andere";
    let id;
    if (portal === "park4night")
        id = path.match(/\/(?:place|lieu|platz)\/(\d+)/)?.[1];
    if (!id)
        id = query.match(/[?&](?:id|siteid|site_id|site|sid|place|poi)=(\d+)/i)?.[1];
    if (!id) {
        const nums = path.match(/\d{3,}/g);
        if (nums)
            id = nums[nums.length - 1];
    }
    const lds = [];
    const walk = (x) => {
        if (Array.isArray(x)) {
            x.forEach(walk);
            return;
        }
        if (x && typeof x === "object") {
            lds.push(x);
            const g = x["@graph"];
            if (g)
                walk(g);
        }
    };
    for (const s of p.selected ? [] : p.jsonLd) {
        try {
            walk(JSON.parse(s));
        }
        catch { /* kaputtes JSON-LD */ }
    }
    const ldPlace = lds.find((o) => o.geo || (o.latitude != null && o.longitude != null))
        ?? lds.find((o) => /Campground|Camp|Lodging|Place|LocalBusiness|Park/.test(String(o["@type"] ?? "")));
    // ---------- Position ----------
    let lat, lon, coordFrom;
    const take = (la, lo, from) => {
        if (lat == null && okPos(la, lo)) {
            lat = la;
            lon = lo;
            coordFrom = from;
        }
    };
    if (ldPlace) {
        const g = (ldPlace.geo ?? ldPlace);
        take(num(g.latitude), num(g.longitude), "json-ld");
    }
    const m = p.selected ? {} : p.meta;
    take(num(m["place:location:latitude"] ?? m["og:latitude"]), num(m["place:location:longitude"] ?? m["og:longitude"]), "meta");
    const gp = String(m["geo.position"] ?? m["ICBM"] ?? m["icbm"] ?? "").split(/[;,]/);
    if (gp.length === 2)
        take(num(gp[0]), num(gp[1]), "meta");
    const pair = (s) => {
        const r = s.match(/(-?\d{1,2}\.\d{3,})\s*(?:,|%2C|\s)\s*(-?\d{1,3}\.\d{3,})/i);
        return r ? [num(r[1]), num(r[2])] : undefined;
    };
    for (const l of p.links) {
        if (lat != null)
            break;
        if (!/google\.[a-z.]+\/maps|maps\.google|goo\.gl\/maps|maps\.apple|waze\.com|openstreetmap\.org|geo:|here\.com|bing\.com\/maps|daddr=|destination=/i.test(l))
            continue;
        const key = l.match(/(?:[?&](?:q|query|ll|daddr|destination|center|mlat|sll|coordinates|to)=|@|geo:|#map=\d+\/)(-?\d{1,2}\.\d{3,})(?:,|%2C|\/)\s*(-?\d{1,3}\.\d{3,})/i);
        if (key)
            take(num(key[1]), num(key[2]), "link");
        else {
            const pr = pair(decodeURIComponent(l.replace(/%(?![0-9a-f]{2})/gi, "")));
            if (pr)
                take(pr[0], pr[1], "link");
        }
    }
    for (const a of p.attrs) {
        const [la, lo] = a.split(",");
        take(num(la), num(lo), "attribut");
    }
    // Text: „Lat: 57.1 Long: -5.2“, „GPS 57.12345, -5.12345“, „N 57° 7.123' W 5° 7.123'“
    const text = p.text;
    const lab = text.match(/lat(?:itude)?\.?\s*[:=]?\s*(-?\d{1,2}[.,]\d{3,})[\s\S]{0,40}?(?:lng|lon|long|longitude)\.?\s*[:=]?\s*(-?\d{1,3}[.,]\d{3,})/i);
    if (lab)
        take(num(lab[1]), num(lab[2]), "text");
    const dms = (deg, min, sec) => Number(deg) + (min ? Number(min.replace(",", ".")) / 60 : 0) + (sec ? Number(sec.replace(",", ".")) / 3600 : 0);
    const hemi = /([NS])\s*(\d{1,2})[°º\s]\s*(\d{1,2}(?:[.,]\d+)?)?['′\s]*(?:(\d{1,2}(?:[.,]\d+)?)["″]?)?\s*[,;/\s]\s*([EWO])\s*(\d{1,3})[°º\s]\s*(\d{1,2}(?:[.,]\d+)?)?['′\s]*(?:(\d{1,2}(?:[.,]\d+)?)["″]?)?/;
    const h1m = text.match(hemi);
    if (h1m && (h1m[3] || h1m[4])) {
        // „O“ steht im Deutschen für Ost, also positiv
        const la = (h1m[1] === "S" ? -1 : 1) * dms(h1m[2], h1m[3], h1m[4]);
        const lo = (h1m[5] === "W" ? -1 : 1) * dms(h1m[6], h1m[7], h1m[8]);
        take(la, lo, "text");
    }
    const post = /(\d{1,2})°\s*(\d{1,2}(?:[.,]\d+)?)['′]\s*(?:(\d{1,2}(?:[.,]\d+)?)["″])?\s*([NS])[\s,;/]+(\d{1,3})°\s*(\d{1,2}(?:[.,]\d+)?)['′]\s*(?:(\d{1,2}(?:[.,]\d+)?)["″])?\s*([EWO])/;
    const pm = text.match(post);
    if (pm) {
        const la = (pm[4] === "S" ? -1 : 1) * dms(pm[1], pm[2], pm[3]);
        const lo = (pm[8] === "W" ? -1 : 1) * dms(pm[5], pm[6], pm[7]);
        take(la, lo, "text");
    }
    const tp = pair(text);
    if (tp)
        take(tp[0], tp[1], "text");
    if (!p.selected && p.scripts) {
        const s = p.scripts;
        const ll = s.match(/(?:LatLng|latLng|setView|marker|center)\s*\(\s*\[?\s*(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})/);
        if (ll)
            take(num(ll[1]), num(ll[2]), "karte");
        const kv = s.match(/["']?lat(?:itude)?["']?\s*[:=]\s*["']?(-?\d{1,2}\.\d{3,})["']?\s*[,;]\s*["']?(?:lng|lon|long|longitude)["']?\s*[:=]\s*["']?(-?\d{1,3}\.\d{3,})/i);
        if (kv)
            take(num(kv[1]), num(kv[2]), "karte");
    }
    // ---------- Name ----------
    const portalWords = /searchforsites|campercontact|park4night|pincamp|adac|search for sites/i;
    const cleanTitle = (t) => {
        const parts = squash(t).split(/\s+[|·–—-]\s+|\s*\|\s*/).filter((x) => x && !portalWords.test(x));
        return parts[0] ?? "";
    };
    const firstLine = text.split(/\n/).map(squash).find((x) => x.length > 2 && x.length < 120) ?? "";
    const name = clip(squash((ldPlace && typeof ldPlace.name === "string" ? ldPlace.name : "")
        || (p.selected ? "" : cleanTitle(m["og:title"] ?? ""))
        || p.h1
        || (p.selected ? firstLine : cleanTitle(p.title))
        || firstLine), 200) || "Neuer Platz";
    // ---------- Zeilen für Ausstattung, Preis, Typ ----------
    const lines = text.split(/\n|\r|\t|•|·/).map(squash).filter(Boolean);
    const short = lines.filter((l) => l.length <= 60);
    const neg = /^(?:no|not|kein|keine|nicht|geen|pas d|sans|ohne|✗|✘|×|❌)\b|\b(?:no|not available|nicht vorhanden|kein|keine|geen|pas de|sans|ohne)\s/i;
    const amen = (re, not) => {
        let v = null;
        for (const l of short) {
            if (!re.test(l) || (not && not.test(l)))
                continue;
            if (neg.test(l)) {
                if (v === null)
                    v = false;
            }
            else
                return true;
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
    const dogs = dogsNo ? "nein" : dogsYes ? "ja" : "unklar";
    const priceLine = lines.find((l) => l.length <= 100 && (/(?:£|€|\bEUR\b|\bGBP\b|\bCHF\b|\bkr\b)\s?\d|\d+(?:[.,]\d{1,2})?\s?(?:€|£|EUR|GBP|CHF)/.test(l)))
        ?? lines.find((l) => l.length <= 60 && /\b(?:price|cost|preis|tarif|prix|prijs)\b/i.test(l) && /\b(?:free|gratis|kostenlos|gratuit|donation|spende)\b/i.test(l));
    const ldPrice = ldPlace && (ldPlace.priceRange || ldPlace.offers?.price);
    const unlabel = (l) => l.replace(/^(?:price|prices|cost|preis|preise|tarif|tarife|prix|prijs)\s*:\s*/i, "");
    const price = ldPrice ? clip(squash(ldPrice), 120) : priceLine ? clip(unlabel(priceLine), 120) : undefined;
    const ldType = ldPlace ? squash(Array.isArray(ldPlace["@type"]) ? ldPlace["@type"].join(" ") : ldPlace["@type"]) : "";
    const typeRe = /\b(?:aire|stellplatz|wohnmobilstellplatz|camperplaats|motorhome (?:stop|parking|aire)|campsite|camp ?site|camping(?:platz)?|caravan park|holiday park|farm|bauernhof|ferme|\bCL\b|\bCS\b|certificated|pub|wild ?camp|freistehen|nature|car park|parking|parkplatz|camperstop|aire de service)\b/i;
    const labeled = short.map((l) => l.match(/^(?:type|site type|typ|platzart|art|category|kategorie|catégorie|soort)\s*:\s*(.+)$/i)?.[1]).find(Boolean);
    const typeLine = labeled ?? short.slice(0, 80).find((l) => l.length <= 50 && l !== name && typeRe.test(l));
    const type = clip(squash(/Campground/i.test(ldType) ? "Campground" : typeLine ?? ""), 80) || undefined;
    // ---------- Adresse, Bewertung ----------
    let address;
    const ldAddr = ldPlace?.address;
    if (typeof ldAddr === "string")
        address = squash(ldAddr);
    else if (ldAddr && typeof ldAddr === "object") {
        address = [ldAddr.streetAddress, ldAddr.postalCode, ldAddr.addressLocality, ldAddr.addressCountry]
            .map((x) => squash(typeof x === "object" && x ? x.name : x)).filter(Boolean).join(", ");
    }
    if (!address) {
        const i = lines.findIndex((l) => /^(?:address|adresse|adres|anschrift|indirizzo)\s*:?\s*$/i.test(l));
        const inline = lines.map((l) => l.match(/^(?:address|adresse|adres|anschrift|indirizzo)\s*:\s*(.{5,})$/i)?.[1]).find(Boolean);
        address = inline ?? (i >= 0 ? lines[i + 1] : undefined);
    }
    address = address ? clip(address, 300) : undefined;
    let rating, reviewCount;
    const agg = (ldPlace?.aggregateRating ?? lds.find((o) => o["@type"] === "AggregateRating"));
    if (agg) {
        const best = num(agg.bestRating) ?? 5;
        const r = num(agg.ratingValue);
        if (r != null && best > 0)
            rating = Math.round((r / best) * 5 * 10) / 10;
        const c = num(agg.reviewCount ?? agg.ratingCount);
        if (c != null)
            reviewCount = Math.round(c);
    }
    const out = {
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
};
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
      .then(function (t) { return req("POST", "/api/inbox", JSON.stringify(c), { "Content-Type": "application/json", "X-Trippa-Token": t }); })
      .then(function () { toast("An Trippa geschickt: " + c.name + (c.lat == null ? " (ohne Position, bitte in Trippa setzen)" : "")); })
      .catch(function (e) { toast("Trippa: " + e.message, true); });
  }
  GM_registerMenuCommand("Platz an Trippa schicken", send);
  if (/searchforsites\.co\.uk|campercontact\.com|park4night\.com|pincamp\.de|pincamp\.com/.test(location.hostname)) {
    var b = document.createElement("button");
    b.type = "button";
    b.textContent = "➜ Trippa";
    b.title = "Diesen Platz an Trippa schicken (Tipp: erst den Eintrag markieren, wenn die Seite viele Plätze zeigt)";
    b.setAttribute("style", "position:fixed;z-index:2147483646;right:16px;bottom:16px;background:#2c68cf;color:#fff;border:0;border-radius:20px;padding:8px 14px;font:600 14px system-ui,sans-serif;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.3)");
    b.addEventListener("mousedown", function (e) { e.preventDefault(); }); // Markierung behalten
    b.addEventListener("click", send);
    document.body.appendChild(b);
  }
})();
