import type { Poi, Stage, Trip, TripBundle, TripSection } from "./schema.js";

/**
 * Abschnitte einer Reise (z. B. je Land). Ein Abschnitt beginnt an seinem `startDay` und reicht bis zum Tag
 * vor dem nächsten; Etappen davor gehören zu keinem Abschnitt. Bearbeiten: putSection/deleteSection in edit.ts.
 */

/** Abschnitte nach Starttag sortiert (auch für alte Reisen ohne das Feld). */
export function sectionsOf(trip: Pick<Trip, "sections"> | { sections?: TripSection[] }): TripSection[] {
  return [...(trip.sections ?? [])].sort((a, b) => a.startDay - b.startDay);
}

/** Abschnitt, zu dem ein Tag gehört (undefined vor dem ersten Abschnitt oder ohne Abschnitte). */
export function sectionOf(trip: Pick<Trip, "sections"> | { sections?: TripSection[] }, day: number): TripSection | undefined {
  let found: TripSection | undefined;
  for (const s of sectionsOf(trip)) if (s.startDay <= day) found = s;
  return found;
}

/** Erster und letzter Tag eines Abschnitts; `to` fehlt beim letzten Abschnitt (offen bis zum Reiseende). */
export function sectionDays(trip: Pick<Trip, "sections"> | { sections?: TripSection[] }, id: string): { from: number; to?: number } | undefined {
  const all = sectionsOf(trip);
  const i = all.findIndex((s) => s.id === id);
  if (i < 0) return undefined;
  const next = all[i + 1];
  return { from: all[i]!.startDay, ...(next ? { to: next.startDay - 1 } : {}) };
}

/** Etappen eines Abschnitts. */
export function sectionStages(b: TripBundle, id: string): Stage[] {
  const r = sectionDays(b.trip, id);
  if (!r) return [];
  return b.stages.filter((s) => s.day >= r.from && (r.to === undefined || s.day <= r.to));
}

/** Text wie „Tag 3–7“ (nach den vorhandenen Etappen; ohne Etappen nach dem Starttag). */
export function sectionDayText(b: TripBundle, id: string): string {
  const st = sectionStages(b, id);
  const r = sectionDays(b.trip, id);
  if (!r) return "";
  if (!st.length) return `ab Tag ${r.from}`;
  const a = st[0]!.day, z = st.at(-1)!.day;
  return a === z ? `Tag ${a}` : `Tag ${a}–${z}`;
}

/**
 * Ausschnitt einer Reise für einen Abschnitt: dessen Etappen, die dort eingeplanten Sehenswürdigkeiten und
 * Nachtplätze und dazu alles noch nicht Eingeplante, das im Gebiet des Abschnitts liegt. Eingeplantes aus anderen
 * Abschnitten fehlt. Der Nachtplatz vor dem Abschnitt ist dabei (Startpunkt der ersten Etappe), ebenso `before`.
 * Unbekannte ID: die ganze Reise.
 */
export function sectionView(b: TripBundle, id: string | null | undefined): TripBundle {
  if (!id || !sectionDays(b.trip, id)) return b;
  const stages = sectionStages(b, id);
  const days = new Set(stages.map((s) => s.day));
  const first = stages[0]?.day ?? sectionDays(b.trip, id)!.from;
  const before = [...b.stages].filter((s) => s.day < first).sort((a, c) => c.day - a.day)[0];

  const plannedDay = new Map<string, number>();
  for (const s of b.stages) for (const p of s.poiIds) plannedDay.set(p, s.day);
  const poiDay = (p: Poi) => p.day ?? plannedDay.get(p.id);
  const nightDays = new Map<string, number[]>();
  for (const s of b.stages) if (s.stayId) nightDays.set(s.stayId, [...(nightDays.get(s.stayId) ?? []), s.day]);

  const inPois = b.pois.filter((p) => { const d = poiDay(p); return d !== undefined && days.has(d); });
  const inStays = b.stays.filter((s) => (nightDays.get(s.id) ?? []).some((d) => days.has(d)) || (before?.stayId === s.id));

  // Gebiet: Wegpunkte, eingeplante Orte und Nachtplätze, mit Rand
  const pts: [number, number][] = [];
  for (const s of stages) pts.push(...s.waypoints);
  for (const x of [...inPois, ...inStays]) pts.push([x.lat, x.lon]);
  const area = box(pts);
  const inArea = (x: { lat: number; lon: number }) => !area || (x.lat >= area.s && x.lat <= area.n && x.lon >= area.w && x.lon <= area.e);

  const pois = b.pois.filter((p) => inPois.includes(p) || (poiDay(p) === undefined && inArea(p)));
  const stays = b.stays.filter((s) => inStays.includes(s) || (!nightDays.has(s.id) && inArea(s)));
  return { trip: b.trip, stages, stays, pois, ...(before ? { before } : {}) };
}

/** Umgebendes Rechteck mit Rand (15 % der Ausdehnung, mindestens etwa 10 km); null ohne Punkte. */
function box(pts: [number, number][]): { s: number; n: number; w: number; e: number } | null {
  if (!pts.length) return null;
  let s = 90, n = -90, w = 180, e = -180;
  for (const [la, lo] of pts) { s = Math.min(s, la); n = Math.max(n, la); w = Math.min(w, lo); e = Math.max(e, lo); }
  const dLa = Math.max((n - s) * 0.15, 0.1), dLo = Math.max((e - w) * 0.15, 0.15);
  return { s: s - dLa, n: n + dLa, w: w - dLo, e: e + dLo };
}

