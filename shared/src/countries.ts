import { COUNTRY_TOPICS, type Advisory, type Country, type CountryNote, type CountryTopic, type PetSpecies } from "./schema.js";

export const SPECIES_LABEL: Record<PetSpecies, string> = { hund: "Hund", katze: "Katze" };

export const TOPIC_LABEL: Record<CountryTopic, string> = {
  sicherheit: "Sicherheit",
  notfall: "Notfall",
  einreise: "Einreise und Zoll",
  verkehr: "Verkehrsregeln",
  umweltzonen: "Umweltzonen",
  maut: "Maut und Vignetten",
  faehren: "Fähren",
  nahverkehr: "Bus, Bahn, Stadt",
  wohnmobil: "Wohnmobil: Strom, Gas, Wasser",
  haustiere: "Haustiere",
  alltag: "Alltag unterwegs",
  gesundheit: "Gesundheit",
};

/** Prüffristen in Monaten je Kapitel (Vorschlag aus dem Landesinfo-Dokument). */
export const TOPIC_MONTHS: Record<CountryTopic, number> = {
  sicherheit: 1, notfall: 12, einreise: 3, verkehr: 12, umweltzonen: 3,
  maut: 6, faehren: 6, nahverkehr: 12, wohnmobil: 12, haustiere: 3, alltag: 12, gesundheit: 12,
};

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

/** Tier, wie es der Filter braucht (Ausschnitt aus `Pet` in schema.ts). */
export interface PetInfo { species: PetSpecies; name: string; breed?: string; weightKg?: number }

export interface NoteFilter {
  /** Zulässiges Gesamtgewicht des Fahrzeugs (t). */
  weightT?: number;
  dog?: boolean;
  /** Tiere der Reise; fehlt = unbekannt (dann gelten Tier-Hinweise als passend). */
  pets?: PetInfo[];
  /** Monate der Reise (1–12). */
  months?: number[];
}

/** Passt der Hinweis zu Fahrzeug, Hund und Reisezeit? Ohne Filter passt alles. */
export function noteMatches(n: CountryNote, f: NoteFilter | undefined, region?: string): boolean {
  if (region && n.region && n.region !== region) return false;
  const a = n.appliesTo;
  if (!a || !f) return true;
  if (a.overWeightT !== undefined && f.weightT !== undefined && f.weightT <= a.overWeightT) return false;
  const dog = f.pets ? f.pets.some((p) => p.species === "hund") : f.dog;
  if (a.dog !== undefined && dog !== undefined && a.dog !== dog) return false;
  if (a.species?.length && f.pets && !f.pets.some((p) => a.species!.includes(p.species))) return false;
  if (a.petOverKg !== undefined && f.pets && !f.pets.some((p) => p.weightKg === undefined || p.weightKg > a.petOverKg!)) return false;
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
  if (a?.species?.length && a.dog !== true) out.push(`nur mit ${a.species.map((x) => SPECIES_LABEL[x]).join(" oder ")}`);
  if (a?.petOverKg !== undefined) out.push(`nur Tiere über ${String(a.petOverKg).replace(".", ",")} kg`);
  if (a?.months?.length) out.push(`nur ${monthRange(a.months)}`);
  if (n.validUntil) out.push(`bis ${n.validUntil.split("-").reverse().join(".")}`);
  return out;
}

/**
 * Tiere der Reise, deren Rasse zu einem Hinweis passt (z. B. „XL Bully“ beim Hinweis zu verbotenen Hundetypen).
 * Nur ein Anhaltspunkt: Ob ein Tier betroffen ist, entscheidet die Behörde, oft nach Aussehen.
 */
export function petHits(n: CountryNote, pets: PetInfo[] = []): PetInfo[] {
  if (!n.breeds?.length) return [];
  const norm = (x: string) => x.toLowerCase().replace(/[^a-zäöüß0-9]+/g, " ").trim();
  return pets.filter((p) => {
    if (!p.breed) return false;
    if (n.appliesTo?.dog === true && p.species !== "hund") return false;
    if (n.appliesTo?.species?.length && !n.appliesTo.species.includes(p.species)) return false;
    const b = norm(p.breed);
    return n.breeds!.some((k) => b.includes(norm(k)));
  });
}

const MONTHS = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];
function monthRange(ms: number[]): string {
  return ms.map((m) => MONTHS[m - 1] ?? String(m)).join(", ");
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
