import {
  DEFAULT_POI_CATEGORIES, DEFAULT_STAY_TYPES, Poi, Stage, Stay, Trip, distanceKm, slugify,
  type TripBundle,
} from "@trippa/shared";

/** Liest ein JSON-Array oder -Objekt, das im HTML hinter `NAME=` steht (Klammern zählen, Strings beachten). */
export function extractLiteral(html: string, name: string): unknown {
  const m = new RegExp(`[\\s,{;]${name}=([\\[{])`).exec(html);
  if (!m) throw new Error(`${name} nicht im HTML gefunden`);
  let i = m.index + m[0].length - 1;
  const start = i;
  let depth = 0, inStr = false, esc = false;
  for (; i < html.length; i++) {
    const c = html[i]!;
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "[" || c === "{") depth++;
    else if (c === "]" || c === "}") {
      depth--;
      if (depth === 0) return JSON.parse(html.slice(start, i + 1));
    }
  }
  throw new Error(`${name}: Ende nicht gefunden`);
}

type Lnk = [string, string];
const links = (l: Lnk[] | undefined) => (l ?? []).map(([label, url]) => ({ label, url }));
const dogs = (d: string) => (d === "ja" || d === "teils" || d === "nein" ? d : "unklar") as "ja" | "teils" | "nein" | "unklar";
const p4nId = (url?: string | null) => url?.match(/park4night\.com\/\w+\/place\/(\d+)/)?.[1];

function isoFromDe(s: string, year: number): string | undefined {
  const m = /(\d{1,2})\.(\d{1,2})\./.exec(s);
  return m ? `${year}-${m[2]!.padStart(2, "0")}-${m[1]!.padStart(2, "0")}` : undefined;
}

function guessCategory(name: string): string {
  const n = name.toLowerCase();
  if (/castle|schloss|palace/.test(n)) return "Castle";
  if (/abbey|priory|ruin/.test(n)) return "Ruine";
  if (/strand|beach|bay|küste/.test(n)) return "Küste";
  if (/fähre|ferry|bridge|brücke|wheel|kelpies/.test(n)) return "Technik";
  if (/brennerei|whisky|ort|town/.test(n)) return "Ort";
  return "Natur";
}

export function parseSchottland(html: string, opts: { by: string; now?: string }): TripBundle {
  const now = opts.now ?? new Date().toISOString();
  const meta = (id: string) => ({ id, updatedAt: now, updatedBy: opts.by });
  const DAYS = extractLiteral(html, "DAYS") as any[];
  const POIS = extractLiteral(html, "POIS") as any[];
  const SLEEP = extractLiteral(html, "SLEEP") as any[];
  const year = 2027;

  // Übernachtungsplätze aus dem Tab „Übernachten“
  const stays = new Map<string, Stay>();
  for (const q of SLEEP) {
    const id = `p4n-${q.id}`;
    stays.set(id, Stay.parse({
      ...meta(id),
      name: q.name.trim(), lat: q.lat, lon: q.lon, type: q.typ, region: q.region,
      source: { kind: "park4night", id: String(q.id), url: `https://park4night.com/de/place/${q.id}` },
      amenities: { power: q.strom, water: q.wasser, disposal: q.ent, wc: q.wc, shower: q.dusche },
      // In der Karte heißt fehlendes „Hunde“: in park4night nicht angegeben.
      dogs: q.hund ? "ja" : "unklar",
      sizeWarning: q.warn ?? undefined, sizeWarningShort: q.wshort ?? undefined,
      membership: q.member ?? undefined,
      sourceRating: q.stars, sourceReviewCount: q.rev,
      verified: q.chk === "web" ? "web" : "quelle",
      note: q.note || undefined,
      links: links(q.links),
    }));
  }

  // Sehenswürdigkeiten aus dem Tab „POIs bewerten“
  const pois: Poi[] = [];
  const usedIds = new Set<string>();
  const uniq = (base: string) => { let id = base, i = 2; while (usedIds.has(id)) id = `${base}-${i++}`; usedIds.add(id); return id; };
  for (const p of POIS) {
    const day = /^Tag (\d+)/.exec(p.route)?.[1];
    pois.push(Poi.parse({
      ...meta(uniq(slugify(p.name))),
      name: p.name, lat: p.lat, lon: p.lon, categories: p.art, priority: p.prio, dogs: dogs(p.dog),
      region: p.region, routeRelation: p.route, day: day ? Number(day) : undefined,
      note: p.note || undefined, links: links(p.links),
    }));
  }

  // Etappen mit geplanter Nacht und Highlights
  const stages: Stage[] = [];
  for (const d of DAYS) {
    let stayId: string | undefined;
    if (d.stay) {
      const pid = p4nId(d.stay.url);
      const byId = pid ? stays.get(`p4n-${pid}`) : undefined;
      const near = [...stays.values()].find((s) => distanceKm(s.lat, s.lon, d.stay.lat, d.stay.lon) < 0.8);
      const hit = byId ?? near;
      const info: string = d.stay.info ?? "";
      if (hit) {
        stayId = hit.id;
        stays.set(hit.id, Stay.parse({ ...hit, note: [hit.note, `Geplant Tag ${d.n}: ${info}`].filter(Boolean).join(" · "), verified: "web" }));
      } else {
        const id = pid ? `p4n-${pid}` : slugify(d.stay.name);
        stayId = id;
        stays.set(id, Stay.parse({
          ...meta(id), name: d.stay.name, lat: d.stay.lat, lon: d.stay.lon,
          type: /park|camp/i.test(d.stay.name) ? "Campingplatz" : "Stellplatz",
          source: pid ? { kind: "park4night", id: pid, url: d.stay.url } : { kind: "andere", url: d.stay.url },
          dogs: /hund\w* (ja|willkommen|an der leine|erlaubt)|hundefreundlich/i.test(info) ? "ja" : "unklar",
          membership: d.stay.flag === "club" ? "Caravan and Motorhome Club (Nicht-Mitglieder mit Aufpreis)" : undefined,
          verified: "web", note: `Geplant Tag ${d.n}: ${info}`, links: links(d.stay.links),
        }));
      }
    }
    const poiIds = new Set(pois.filter((p) => p.day === d.n).map((p) => p.id));
    for (const h of d.hl ?? []) {
      const match = pois
        .map((p) => ({ p, km: distanceKm(p.lat, p.lon, h.lat, h.lon) }))
        .filter((x) => x.km < 1.5)
        .sort((a, b) => a.km - b.km)[0]?.p;
      if (match) { poiIds.add(match.id); continue; }
      const np = Poi.parse({
        ...meta(uniq(slugify(h.name))), name: h.name, lat: h.lat, lon: h.lon,
        categories: [guessCategory(h.name)], priority: "Should", dogs: dogs(h.dog),
        routeRelation: `Tag ${d.n}`, day: d.n,
        note: [h.note, "aus den Etappen-Highlights übernommen, Kategorie und Priorität prüfen"].filter(Boolean).join(" · "),
        links: links(h.links),
      });
      pois.push(np);
      poiIds.add(np.id);
    }
    stages.push(Stage.parse({
      ...meta(`tag-${String(d.n).padStart(2, "0")}`),
      day: d.n, date: isoFromDe(d.date, year), title: d.title, waypoints: d.route,
      km: d.km || undefined, driveTime: d.h && d.h !== "–" ? d.h : undefined,
      stayId: stayId ?? (d.n === 6 ? stages.find((s) => s.day === 5)?.stayId : undefined),
      poiIds: [...poiIds], optional: !!d.optional,
      note: d.optional ? "Ruhetag, Ausflug optional" : undefined,
    }));
  }

  const trip = Trip.parse({
    ...meta("schottland-2027"),
    name: "Schottland 2027",
    startDate: stages[0]?.date ?? "2027-05-16",
    endDate: stages.at(-1)?.date ?? "2027-05-30",
    vehicle: { lengthM: 7.5, heightM: 3.0, weightT: 4.4, lengthWithRackM: 8.0, dog: true },
    members: [],
    defaultMap: "google",
    poiCategories: DEFAULT_POI_CATEGORIES,
    stayTypes: DEFAULT_STAY_TYPES,
    note: "Hull ↔ Hull mit der Fähre, 16.–30. Mai 2027. Importiert aus der Schottland-2027-Routenkarte.",
  });

  return { trip, stages, stays: [...stays.values()], pois };
}
