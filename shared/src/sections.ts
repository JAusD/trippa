import type { Poi, Stage, Trip, TripBundle, TripSection } from "./schema.js";
import { normalizeTrip } from "./store.js";

/**
 * Abschnitte einer Reise (z. B. Anreise, ein Land, Rückreise). Jeder Abschnitt ist ein Zeitraum (startDate bis
 * endDate); Etappen gehören über ihr Datum dazu. Zwei Zählungen: Tag der Reise (`stage.day`) und Tag im Abschnitt
 * (dayInSection). Zwei Abschnitte dürfen sich um genau einen Tag überschneiden (Übergabetag, isHandover); er zählt
 * zum späteren Abschnitt, Reise und „Tag der Reise“ zählen ihn einmal. Bearbeiten: putSection/deleteSection in edit.ts. Prüfen: sectionIssues.
 */

type WithSections = Pick<Trip, "sections"> | { sections?: TripSection[]; startDate?: string; endDate?: string };
/** Abschnitt mit sicher gesetztem Zeitraum (nach normalizeTrip immer der Fall). */
export type DatedSection = TripSection & { startDate: string; endDate: string };

export const plusDays = (iso: string, n: number) => {
  const d = new Date(iso + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
/** Tage von a bis b (b − a). */
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + "T12:00:00Z") - Date.parse(a + "T12:00:00Z")) / 864e5);
/** „16.05.“ */
export const dayMonth = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.`;
/** „16.05.–30.05.“ bzw. „16.05.“ */
export const dateRangeText = (a: string, z: string) => (a === z ? dayMonth(a) : `${dayMonth(a)}–${dayMonth(z)}`);

/** Abschnitte nach Beginn sortiert, mit Zeitraum (auch für Abschnitte aus der ersten Version und Reisen ohne das Feld). */
export function sectionsOf(trip: WithSections): DatedSection[] {
  const all = trip.sections ?? [];
  if (all.some((s) => !s.startDate || !s.endDate)) return normalizeTrip(trip as Trip).sections as DatedSection[];
  return ([...all] as DatedSection[]).sort((a, b) => a.startDate.localeCompare(b.startDate));
}

/** Datum einer Etappe; fehlt es, gilt Reisebeginn + Tag − 1. */
export function stageDate(trip: Pick<Trip, "startDate">, st: { day: number; date?: string }): string {
  return st.date ?? plusDays(trip.startDate, st.day - 1);
}

/** Datum eines Tages der Reise (Zahl) oder einer Etappe. */
const dateOf = (trip: { startDate: string }, x: number | { day: number; date?: string }) =>
  typeof x === "number" ? plusDays(trip.startDate, x - 1) : stageDate(trip, x);

/** Anzahl Tage von Beginn bis Ende (beide mitgezählt). */
const spanDays = (s: DatedSection) => daysBetween(s.startDate, s.endDate) + 1;

/**
 * Übergabetag: `a` endet am Tag, an dem `c` beginnt (z. B. Fähre oder Grenzübertritt). Erlaubt, wenn beide
 * Abschnitte länger als einen Tag sind. Der Tag zählt zum späteren Abschnitt (dort endet er, dort ist die Nacht).
 */
export const isHandover = (a: DatedSection, c: DatedSection) =>
  a.endDate === c.startDate && spanDays(a) > 1 && spanDays(c) > 1;

/**
 * Warum sich zwei Abschnitte nicht vertragen (undefined, wenn sie sich nicht oder nur um einen Übergabetag
 * überschneiden).
 */
export function sectionClash(a: DatedSection, c: DatedSection): string | undefined {
  if (!(a.startDate <= c.endDate && c.startDate <= a.endDate)) return undefined;
  if (isHandover(a, c) || isHandover(c, a)) return undefined;
  const r = (s: DatedSection) => `„${s.name}“ (${dateRangeText(s.startDate, s.endDate)})`;
  if (a.endDate === c.startDate || c.endDate === a.startDate)
    return `${r(a)} und ${r(c)} teilen sich einen Tag. Ein Übergabetag geht nur zwischen Abschnitten mit mindestens zwei Tagen.`;
  return `${r(a)} und ${r(c)} überlappen sich um mehr als einen Tag. Erlaubt ist höchstens ein Übergabetag (Ende des einen = Beginn des anderen).`;
}

/** Alle Abschnitte, die einen Tag enthalten (zwei an einem Übergabetag), nach Beginn sortiert. */
export function sectionsAt(trip: WithSections & { startDate: string }, x: number | { day: number; date?: string }): DatedSection[] {
  const d = dateOf(trip, x);
  return sectionsOf(trip).filter((s) => s.startDate <= d && d <= s.endDate);
}

/**
 * Abschnitt eines Tages der Reise (Zahl) oder einer Etappe (über ihr Datum); undefined in einer Lücke oder ohne
 * Abschnitte. An einem Übergabetag der spätere Abschnitt.
 */
export function sectionOf(trip: WithSections & { startDate: string }, x: number | { day: number; date?: string }): DatedSection | undefined {
  return sectionsAt(trip, x).at(-1);
}

/** Übergabetag an diesem Tag: von welchem Abschnitt zu welchem (undefined an anderen Tagen). */
export function handoverAt(trip: WithSections & { startDate: string }, x: number | { day: number; date?: string }): { from: DatedSection; to: DatedSection } | undefined {
  const at = sectionsAt(trip, x);
  if (at.length < 2) return undefined;
  return { from: at[0]!, to: at.at(-1)! };
}

/** Tage, die zu einem Abschnitt zählen: sein Zeitraum ohne einen Übergabetag am Ende. */
export function sectionDays(trip: WithSections, sec: DatedSection): number {
  const handoverOut = sectionsOf(trip).some((o) => o.id !== sec.id && isHandover(sec, o));
  return spanDays(sec) - (handoverOut ? 1 : 0);
}

/** Etappen eines Abschnitts (nach Datum). */
export function sectionStages(b: TripBundle, id: string): Stage[] {
  const sec = sectionsOf(b.trip).find((s) => s.id === id);
  if (!sec) return [];
  return b.stages.filter((st) => { const d = stageDate(b.trip, st); return sec.startDate <= d && d <= sec.endDate; });
}

/** Text wie „Tag 4–18 · 16.05.–30.05.“ (Tage der Reise nach den vorhandenen Etappen, dazu der Zeitraum). */
export function sectionDayText(b: TripBundle, id: string): string {
  const sec = sectionsOf(b.trip).find((s) => s.id === id);
  if (!sec) return "";
  const st = sectionStages(b, id);
  const dates = dateRangeText(sec.startDate, sec.endDate);
  if (!st.length) return dates;
  const a = st[0]!.day, z = st.at(-1)!.day;
  return `${a === z ? `Tag ${a}` : `Tag ${a}–${z}`} · ${dates}`;
}

/**
 * Tag im Abschnitt: n-ter Tag von `of` Tagen in `section` (undefined ohne Abschnitt). An einem Übergabetag zählt der
 * Tag zum späteren Abschnitt; `handover` nennt dann beide (beim früheren als „Übergabetag“ anzeigen).
 */
export function dayInSection(trip: WithSections & { startDate: string }, st: { day: number; date?: string }):
  { n: number; of: number; section: DatedSection; handover?: { from: DatedSection; to: DatedSection } } | undefined {
  const sec = sectionOf(trip, st);
  if (!sec) return undefined;
  const handover = handoverAt(trip, st);
  return { n: daysBetween(sec.startDate, stageDate(trip, st)) + 1, of: sectionDays(trip, sec), section: sec, ...(handover ? { handover } : {}) };
}

/**
 * Kurztext für „Tag im Abschnitt“: „Tag 3 im Abschnitt“, am Übergabetag „Tag 1 im Abschnitt · Übergabetag von Highlands“,
 * in der Ansicht des früheren Abschnitts (`viewId`) „Übergabetag → Inseln“. Leer ohne Abschnitt.
 */
export function dayInSectionText(trip: WithSections & { startDate: string }, st: { day: number; date?: string }, viewId?: string | null): string {
  const d = dayInSection(trip, st);
  if (!d) return "";
  if (d.handover && viewId === d.handover.from.id) return `Übergabetag → ${d.handover.to.name}`;
  return `Tag ${d.n} im Abschnitt${d.handover ? ` · Übergabetag von ${d.handover.from.name}` : ""}`;
}

export interface SectionIssue {
  kind: "gap" | "overlap";
  /** Zeitraum der Lücke bzw. Überlappung. */
  from: string; to: string;
  text: string;
}

/**
 * Prüft die Abschnitte gegen die Reise: Überlappungen zwischen Abschnitten (außer einem Übergabetag) und Lücken (Tage der Reise ohne Abschnitt,
 * auch am Anfang oder Ende). Ohne Abschnitte keine Hinweise. Zusammen decken die Abschnitte genau die Reise ab,
 * wenn die Liste leer ist.
 */
export function sectionIssues(trip: WithSections & { startDate: string; endDate: string }): SectionIssue[] {
  const all = sectionsOf(trip);
  if (!all.length) return [];
  const out: SectionIssue[] = [];
  const gap = (from: string, to: string) => {
    if (from > to) return;
    out.push({ kind: "gap", from, to, text: `${dateRangeText(from, to)}: ${from === to ? "Tag liegt" : "Tage liegen"} in keinem Abschnitt.` });
  };
  gap(trip.startDate, plusDays(all[0]!.startDate, -1));
  let last = all[0]!, reach = last.endDate;
  for (const s of all.slice(1)) {
    if (s.startDate === reach && isHandover(last, s)) {
      // Übergabetag: erlaubt, keine Meldung
    } else if (s.startDate <= reach) {
      const to = s.endDate < reach ? s.endDate : reach;
      out.push({ kind: "overlap", from: s.startDate, to, text: `${dateRangeText(s.startDate, to)}: „${last.name}“ und „${s.name}“ überlappen sich${s.startDate === to ? "" : " um mehr als einen Tag"}.` });
    } else gap(plusDays(reach, 1), plusDays(s.startDate, -1));
    if (s.endDate > reach) { reach = s.endDate; last = s; }
  }
  gap(plusDays(reach, 1), trip.endDate);
  return out;
}

/**
 * Welche Etappen wechseln den Abschnitt von `before` zu `after` (gleiche Etappen-IDs)? Für die Vorschau im Formular.
 * Tage nach der Zählung in `after`. Ohne Abschnitt heißt „kein Abschnitt“.
 */
export function sectionMoves(before: TripBundle, after: TripBundle): { from: string; to: string; days: number[] }[] {
  const out: { from: string; to: string; days: number[] }[] = [];
  const old = new Map(before.stages.map((s) => [s.id, s]));
  for (const st of [...after.stages].sort((a, b) => a.day - b.day)) {
    const o = old.get(st.id);
    if (!o) continue;
    const a = sectionOf(before.trip, o), z = sectionOf(after.trip, st);
    if (a?.id === z?.id) continue;
    const from = a?.name ?? "kein Abschnitt", to = z?.name ?? "kein Abschnitt";
    const last = out.at(-1);
    if (last && last.from === from && last.to === to && last.days.at(-1) === st.day - 1) last.days.push(st.day); else out.push({ from, to, days: [st.day] });
  }
  return out;
}

/** „Tag 6–7 wechseln von Highlands zu Inseln“ */
export function sectionMovesText(m: ReturnType<typeof sectionMoves>): string[] {
  return m.map((x) => {
    const a = x.days[0]!, z = x.days.at(-1)!;
    return `${a === z ? `Tag ${a} wechselt` : `Tag ${a}–${z} wechseln`} von ${x.from} zu ${x.to}`;
  });
}

/** Namensvorschlag für einen Abschnitt, der die bisherige Reise aufnimmt: Reisename ohne Jahreszahl. */
export function restSectionName(trip: Pick<Trip, "name">): string {
  return trip.name.replace(/\s*\b(19|20)\d{2}\b\s*/g, " ").trim() || trip.name;
}

/**
 * Ausschnitt einer Reise für einen Abschnitt: dessen Etappen, die dort eingeplanten Sehenswürdigkeiten und
 * Nachtplätze und dazu alles noch nicht Eingeplante, das im Gebiet des Abschnitts liegt. Eingeplantes aus anderen
 * Abschnitten fehlt. Der Nachtplatz vor dem Abschnitt ist dabei (Startpunkt der ersten Etappe), ebenso `before`.
 * Unbekannte ID: die ganze Reise.
 */
export function sectionView(b: TripBundle, id: string | null | undefined): TripBundle {
  const sec = id ? sectionsOf(b.trip).find((s) => s.id === id) : undefined;
  if (!sec) return b;
  const stages = sectionStages(b, sec.id);
  const days = new Set(stages.map((s) => s.day));
  const first = stages[0];
  const before = first ? [...b.stages].filter((s) => s.day < first.day).sort((a, c) => c.day - a.day)[0] : undefined;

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


/** Quelle der Parkplatzsuche an einem Tag: Abschnitt, sonst Reise, sonst „auto“ (OpenStreetMap, bei Ausfall Google). */
export function parkingSourceFor(trip: Pick<Trip, "startDate" | "sections"> & { parkingSource?: Trip["parkingSource"] }, at?: { day: number; date?: string }): NonNullable<Trip["parkingSource"]> {
  const own = at ? sectionOf(trip, at)?.parkingSource : undefined;
  return own ?? trip.parkingSource ?? "auto";
}
