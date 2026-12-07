import type { Poi, Stage, Trip, TripBundle, TripSection } from "./schema.js";

/**
 * Abschnitte einer Reise (z. B. je Land). Ein Abschnitt beginnt an seinem `startDay` und reicht bis zum Tag
 * vor dem nächsten; Etappen davor gehören zu keinem Abschnitt. Bearbeiten: putSection/deleteSection in edit.ts.
 */

/** Abschnitte nach Starttag sortiert (auch für alte Reisen ohne das Feld). */
export function sectionsOf(trip: Pick<Trip, "sections"> | { sections?: TripSection[] }): TripSection[] {
  return [...(trip.sections ?? [])].sort((a, b) => a.startDay - b.startDay);
}

/**
 * Abschnitt, zu dem ein Tag gehört (undefined nur ohne Abschnitte). Gibt es Abschnitte, liegt jeder Tag in einem:
 * Der erste Abschnitt gilt immer ab Tag 1, auch wenn ein älterer Eintrag einen späteren Starttag trägt.
 */
export function sectionOf(trip: Pick<Trip, "sections"> | { sections?: TripSection[] }, day: number): TripSection | undefined {
  const all = sectionsOf(trip);
  let found = all[0];
  for (const s of all) if (s.startDay <= day) found = s;
  return found;
}

/** Erster und letzter Tag eines Abschnitts; `to` fehlt beim letzten Abschnitt (offen bis zum Reiseende). Der erste beginnt an Tag 1. */
export function sectionDays(trip: Pick<Trip, "sections"> | { sections?: TripSection[] }, id: string): { from: number; to?: number } | undefined {
  const all = sectionsOf(trip);
  const i = all.findIndex((s) => s.id === id);
  if (i < 0) return undefined;
  const next = all[i + 1];
  return { from: i === 0 ? 1 : all[i]!.startDay, ...(next ? { to: next.startDay - 1 } : {}) };
}

/**
 * Welche Tage wechseln den Abschnitt, wenn `trip` zu `next` wird? Für den Hinweis im Formular,
 * z. B. [{ from: "Highlands", to: "Inseln", days: [6, 7] }]. Neue Abschnitte heißen `to`, Tage ohne Abschnitt „–“.
 */
export function sectionMoves(days: number[], trip: { sections?: TripSection[] }, next: { sections?: TripSection[] }): { from: string; to: string; days: number[] }[] {
  const out: { from: string; to: string; days: number[] }[] = [];
  for (const d of [...days].sort((a, b) => a - b)) {
    const a = sectionOf(trip, d), z = sectionOf(next, d);
    if (a?.id === z?.id) continue;
    const from = a?.name ?? "–", to = z?.name ?? "–";
    const last = out.at(-1);
    if (last && last.from === from && last.to === to) last.days.push(d); else out.push({ from, to, days: [d] });
  }
  return out;
}

/** „Tag 6–7 wechseln von Highlands zu Inseln“ */
export function sectionMovesText(m: ReturnType<typeof sectionMoves>): string[] {
  return m.map((x) => {
    const a = x.days[0]!, z = x.days.at(-1)!;
    const t = a === z ? `Tag ${a} wechselt` : x.days.length === z - a + 1 ? `Tag ${a}–${z} wechseln` : `Tage ${x.days.join(", ")} wechseln`;
    return `${t} von ${x.from} zu ${x.to}`;
  });
}

/** Vorschlag für den Namen des Abschnitts, der beim ersten Abschnitt die übrigen Tage aufnimmt: Reisename ohne Jahreszahl. */
export function restSectionName(trip: Pick<Trip, "name">): string {
  return trip.name.replace(/\s*\b(19|20)\d{2}\b\s*/g, " ").trim() || trip.name;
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

