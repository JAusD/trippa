import { z } from "zod";
import { Link, Verified } from "./schema.js";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Datum als JJJJ-MM-TT");

/** Kapitel einer Landesinfo, in dieser Reihenfolge angezeigt. */
export const COUNTRY_TOPICS = [
  "sicherheit", "notfall", "einreise", "verkehr", "umweltzonen",
  "maut", "faehren", "nahverkehr", "alltag", "gesundheit",
] as const;
export const CountryTopic = z.enum(COUNTRY_TOPICS);
export type CountryTopic = (typeof COUNTRY_TOPICS)[number];

export const TOPIC_LABEL: Record<CountryTopic, string> = {
  sicherheit: "Sicherheit",
  notfall: "Notfall",
  einreise: "Einreise und Zoll",
  verkehr: "Verkehrsregeln",
  umweltzonen: "Umweltzonen",
  maut: "Maut und Vignetten",
  faehren: "Fähren",
  nahverkehr: "Bus, Bahn, Stadt",
  alltag: "Alltag unterwegs",
  gesundheit: "Gesundheit",
};

/** Prüffristen in Monaten je Kapitel (Vorschlag aus dem Landesinfo-Dokument). */
export const TOPIC_MONTHS: Record<CountryTopic, number> = {
  sicherheit: 1, notfall: 12, einreise: 3, verkehr: 12, umweltzonen: 3,
  maut: 6, faehren: 6, nahverkehr: 12, alltag: 12, gesundheit: 12,
};

/** Ein einzelner Hinweis zu einem Land. Ohne Quelle gibt es keinen Hinweis. */
export const CountryNote = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "nur Kleinbuchstaben, Ziffern und Bindestriche"),
  topic: CountryTopic,
  /** Teilgebiet (z. B. "sct"); fehlt = gilt im ganzen Land. */
  region: z.string().optional(),
  title: z.string().min(1),
  text: z.string().min(1),
  /** Gilt nur für bestimmte Reisen; fehlende Angabe heißt „gilt immer“. */
  appliesTo: z.object({
    /** Nur ab diesem zulässigen Gesamtgewicht (t). */
    overWeightT: z.number().positive().optional(),
    /** Nur mit Hund an Bord. */
    dog: z.boolean().optional(),
    /** Nur in diesen Monaten (1–12), z. B. Winterreifen. */
    months: z.array(z.number().int().min(1).max(12)).optional(),
  }).optional(),
  validUntil: isoDate.optional(),
  /** Hinweis mit Aufgabe (z. B. „ETA beantragen“): erscheint abhakbar und in der Aufgabenliste der Reise. */
  todo: z.object({
    text: z.string().min(1),
    when: z.enum(["vorher", "unterwegs"]).default("vorher"),
  }).optional(),
  sources: z.array(Link).min(1, "mindestens eine Quelle"),
  checkedAt: isoDate,
  checkedBy: z.string().min(1),
  verified: Verified.default("web"),
  /** Prüffrist in Monaten; ohne Angabe gilt die Frist des Kapitels. */
  reviewMonths: z.number().int().positive().optional(),
});
export type CountryNote = z.infer<typeof CountryNote>;

/** Warnstatus aus einer amtlichen Quelle (Auswärtiges Amt, FCDO). */
export const Advisory = z.object({
  provider: z.enum(["aa", "fcdo"]),
  level: z.enum(["keine", "teilwarnung", "warnung", "situation", "unbekannt"]),
  /** Stand der Quelle (ISO-Zeit), soweit sie ihn nennt. */
  sourceUpdatedAt: z.string().optional(),
  fetchedAt: z.string(),
  url: z.url(),
  /** Kurzer Änderungshinweis der Quelle (FCDO `change_description`). */
  summary: z.string().optional(),
});
export type Advisory = z.infer<typeof Advisory>;

export const Country = z.object({
  /** ISO-3166-1-Alpha-2 in Kleinbuchstaben, z. B. "gb". */
  id: z.string().regex(/^[a-z]{2}$/),
  name: z.string().min(1),
  regions: z.array(z.object({ id: z.string().min(1), name: z.string().min(1) })).default([]),
  basics: z.object({
    drivingSide: z.enum(["links", "rechts"]).optional(),
    currency: z.string().optional(),
    emergency: z.string().optional(),
  }).default({}),
  notes: z.array(CountryNote).default([]),
});
export type Country = z.infer<typeof Country>;

/** Zustand eines Hinweises: grün aktuell, gelb Prüfung fällig, rot veraltet. */
export type NoteStatus = "aktuell" | "faellig" | "veraltet";

export function noteStatus(n: CountryNote, today = new Date()): NoteStatus {
  if (n.validUntil && n.validUntil < iso(today)) return "veraltet";
  const months = n.reviewMonths ?? TOPIC_MONTHS[n.topic];
  const due = new Date(`${n.checkedAt}T00:00:00Z`);
  due.setUTCMonth(due.getUTCMonth() + months);
  if (today > due) return "veraltet";
  const warn = new Date(due);
  warn.setUTCDate(warn.getUTCDate() - 30);
  return today > warn ? "faellig" : "aktuell";
}

/** Schlechtester Zustand einer Liste; leere Liste gilt als aktuell. */
export function worstStatus(notes: CountryNote[], today = new Date()): NoteStatus {
  let worst: NoteStatus = "aktuell";
  for (const n of notes) {
    const s = noteStatus(n, today);
    if (s === "veraltet") return "veraltet";
    if (s === "faellig") worst = "faellig";
  }
  return worst;
}

export interface NoteFilter {
  /** Zulässiges Gesamtgewicht des Fahrzeugs (t). */
  weightT?: number;
  dog?: boolean;
  /** Monate der Reise (1–12). */
  months?: number[];
}

/** Passt der Hinweis zu Fahrzeug, Hund und Reisezeit? Ohne Filter passt alles. */
export function noteMatches(n: CountryNote, f: NoteFilter | undefined, region?: string): boolean {
  if (region && n.region && n.region !== region) return false;
  const a = n.appliesTo;
  if (!a || !f) return true;
  if (a.overWeightT !== undefined && f.weightT !== undefined && f.weightT <= a.overWeightT) return false;
  if (a.dog !== undefined && f.dog !== undefined && a.dog !== f.dog) return false;
  if (a.months?.length && f.months?.length && !a.months.some((m) => f.months!.includes(m))) return false;
  return true;
}

/** Hinweise eines Landes, gefiltert und nach Kapitelreihenfolge sortiert. */
export function notesFor(c: Country, opts: { region?: string; filter?: NoteFilter } = {}): CountryNote[] {
  return c.notes
    .filter((n) => noteMatches(n, opts.filter, opts.region))
    .sort((a, b) => COUNTRY_TOPICS.indexOf(a.topic) - COUNTRY_TOPICS.indexOf(b.topic) || a.title.localeCompare(b.title, "de"));
}

export const ADVISORY_LABEL: Record<Advisory["level"], string> = {
  keine: "keine Reisewarnung",
  teilwarnung: "Teilreisewarnung",
  warnung: "Reisewarnung",
  situation: "Sicherheitshinweis",
  unbekannt: "Status unbekannt",
};

/** Gültigkeitsbereich eines Hinweises in kurzen Worten, z. B. „nur Schottland“, „nur über 3,5 t“. Leer = gilt überall. */
export function noteScope(n: CountryNote, regions: { id: string; name: string }[] = []): string[] {
  const out: string[] = [];
  if (n.region) out.push(`nur in ${regions.find((r) => r.id === n.region)?.name ?? n.region}`);
  const a = n.appliesTo;
  if (a?.overWeightT !== undefined) out.push(`nur über ${String(a.overWeightT).replace(".", ",")} t`);
  if (a?.dog === true) out.push("nur mit Hund");
  if (a?.dog === false) out.push("nur ohne Hund");
  if (a?.months?.length) out.push(`nur ${monthRange(a.months)}`);
  if (n.validUntil) out.push(`bis ${n.validUntil.split("-").reverse().join(".")}`);
  return out;
}

const MONTHS = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];
function monthRange(ms: number[]): string {
  return ms.map((m) => MONTHS[m - 1] ?? String(m)).join(", ");
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
