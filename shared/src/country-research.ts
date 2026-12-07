import { TOPIC_LABEL, TOPIC_MONTHS, worstStatus } from "./countries.js";
import { countryFor, countryName } from "./country-data.js";
import { tripMonths, type TripCountry } from "./country-geo.js";
import { tripPets } from "./edit.js";
import { defaultVehicle } from "./routing.js";
import { COUNTRY_TOPICS, type Trip } from "./schema.js";

/**
 * Recherche der Landesinfo über Claude. Die App legt keine Hinweise selbst an: Sie zeigt, welche Länder der Reise
 * noch keine (oder eine veraltete) Landesinfo haben, und gibt einen kurzen Auftrag zum Kopieren aus. Claude erledigt
 * ihn mit dem trippa-MCP-Server (list_country_research, save_country_info) nach der Anleitung unten.
 */

/** Was je Kapitel recherchiert werden soll. */
const TOPIC_SCOPE: Record<(typeof COUNTRY_TOPICS)[number], string> = {
  sicherheit: "Nur Status und Link der Reisewarnung (Auswärtiges Amt, ggf. GOV.UK). Texte des Auswärtigen Amts nie gekürzt oder umformuliert wiedergeben, nur verlinken.",
  notfall: "Notrufnummern (112 und nationale Nummern), Pannenhilfe.",
  einreise: "Ausweisdokumente, elektronische Einreiseerlaubnis (z. B. ETA, ETIAS), Zoll- und Mitnahmeregeln (Lebensmittel, Bargeld, Alkohol).",
  verkehr: "Promillegrenze, Tempolimits (auch für Wohnmobile über 3,5 t), Licht, Pflichtausrüstung (Warnweste, Warndreieck, Verbandkasten), Winterreifen bzw. Schneeketten mit Monaten, Besonderheiten (z. B. Vorfahrt, Kreisverkehr, Tunnel).",
  umweltzonen: "Umweltzonen und Plaketten, Registrierungspflicht für ausländische Fahrzeuge, betroffene Städte.",
  maut: "Autobahn-, Tunnel-, Brücken- und Fährmaut; Vignette oder Box; Fahrzeugklassen nach Höhe und Gewicht; Zahlung ohne Schranke mit Frist.",
  faehren: "Wichtige Fähren mit Buchungshinweisen für Wohnmobile (Länge, Höhe).",
  nahverkehr: "Bus, Bahn, Fahrrad, städtische Angebote (z. B. Park and Ride), Tickets und Apps.",
  wohnmobil: "Strom (Steckdosentyp, Schuko- oder CEE-Adapter, Absicherung, Polarität), Gas (deutsche Flaschen befüllen oder tauschen, Landesflaschen mieten oder kaufen, Entnahme- und LPG-Adapter), Trinkwasser (Qualität des Leitungswassers, Hinweise an Ver- und Entsorgungsstellen), Übernachten außerhalb von Plätzen (erlaubt, geduldet, verboten).",
  haustiere: "Einreise mit Hund und Katze (Chip, Tollwut, Heimtierausweis, Bandwurmbehandlung), verbotene oder gelistete Rassen und Typen mit Leinen- und Maulkorbpflicht, Regeln an Stränden, in Nationalparks und auf Fähren.",
  alltag: "Währung, Bargeld oder Karte, Ladenöffnung, Sonn- und Feiertage, Mobilfunk-Roaming.",
  gesundheit: "Krankenversicherung (EHIC bzw. GHIC), Apotheken, besondere Risiken (z. B. Zecken, Hitze).",
};

/** Ausführliche Anleitung für Claude; steht in der Antwort von list_country_research. */
export const COUNTRY_RESEARCH_GUIDE = [
  "Recherchiere für jedes Land die Landesinfo für eine Wohnmobilreise und speichere sie mit save_country_info. Sprache: Deutsch, kurz und sachlich.",
  "",
  "Kapitel (topic) und Inhalt:",
  ...COUNTRY_TOPICS.map((t) => `- ${t} (${TOPIC_LABEL[t]}, Prüffrist ${TOPIC_MONTHS[t]} Monate): ${TOPIC_SCOPE[t]}`),
  "",
  "Regeln:",
  "1. Jeder Hinweis braucht mindestens eine Quelle (label, url), möglichst amtlich (Ministerien, Behörden, Betreiber, Your Europe, ADAC). Ohne Quelle kein Hinweis. Keine erfundenen Zahlen; was nicht belegt ist, so benennen oder weglassen.",
  "2. checkedAt ist das heutige Datum (JJJJ-MM-TT), checkedBy \"claude-recherche\", verified \"web\". validUntil nur, wenn eine Regel absehbar endet.",
  "3. Hinweis-IDs: Länderkürzel, Teilgebiet falls vorhanden, Stichwort, z. B. \"it-ztl\", \"gb-sct-promille\". Bestehende IDs (existingNoteIds) weiterverwenden, wenn derselbe Inhalt aktualisiert wird.",
  "4. Gilt ein Hinweis nur für einen Teil des Landes, region setzen (und das Teilgebiet unter regions anlegen). Gilt er nur für Fahrzeuge über einem Gewicht, nur mit Hund oder Katze, nur für Tiere über einem Gewicht oder nur in bestimmten Monaten: appliesTo mit overWeightT, dog, species, petOverKg, months.",
  "5. Betrifft ein Hinweis bestimmte Rassen oder Typen (z. B. verbotene Hunderassen), breeds mit kleingeschriebenen Stichwörtern setzen.",
  "6. Muss man etwas tun (beantragen, kaufen, registrieren, bezahlen, Tierarzttermin), todo setzen: text als kurze Aufgabe, when \"vorher\" oder \"unterwegs\". Daraus entsteht die Aufgabenliste der Reise.",
  "7. Die Reise (vehicle, pets, months, regions) bestimmt die Schwerpunkte: Regeln für das Fahrzeuggewicht und die mitreisenden Tiere immer prüfen. Allgemeine Hinweise trotzdem aufnehmen, die App filtert.",
  "8. basics: drivingSide (links/rechts), currency (ISO-Code), emergency (z. B. \"112\").",
  "9. Keine Inhalte aus Park4Night übernehmen, keine Texte wörtlich kopieren, nur zusammenfassen und verlinken.",
  "10. Gibt es zu einem Land einen Auftrag mit note, die Frage darin besonders beantworten.",
].join("\n");

/** Kurzer Auftrag zum Kopieren in Claude (mit dem trippa-MCP-Server). */
export function countryResearchAsk(tripId: string, countries: string[] = []): string {
  const which = countries.length ? ` für ${countries.map((c) => c.toUpperCase()).join(", ")}` : "";
  return `Erledige mit dem trippa-MCP-Server die Landesinfo-Recherche der Reise ${tripId}${which}: ` +
    "list_country_research aufrufen, dann je offenem Land der Anleitung (guide) folgen, per Websuche alle Kapitel inklusive Haustiere und Wohnmobil " +
    "mit Quellen recherchieren und das Ergebnis mit save_country_info speichern.";
}

export type ResearchState = "fehlt" | "angefragt" | "veraltet" | "faellig" | "aktuell";

export interface ResearchItem {
  country: string;
  name: string;
  state: ResearchState;
  regions: string[];
  transit: boolean;
  note?: string;
  existingNoteIds: string[];
}

/** Stand der Landesinfo je Land der Reise: fehlt, angefragt, veraltet, fällig, aktuell. */
export function researchState(trip: Trip, countries: TripCountry[], today = new Date()): ResearchItem[] {
  return countries.map((tc) => {
    const c = countryFor(tc.id, trip);
    const req = (trip.countryRequests ?? []).find((r) => r.country === tc.id);
    const status = c ? worstStatus(c.notes, today) : null;
    const state: ResearchState = req ? "angefragt" : !c || !c.notes.length ? "fehlt" : status!;
    return {
      country: tc.id, name: countryName(tc.id, trip), state, regions: tc.regions, transit: tc.transit,
      note: req?.note, existingNoteIds: c?.notes.map((n) => n.id) ?? [],
    };
  });
}

/** Rahmen der Reise für die Recherche: Fahrzeug, Tiere, Monate. */
export function researchContext(trip: Trip) {
  const v = defaultVehicle(trip);
  return {
    trip: { id: trip.id, name: trip.name, startDate: trip.startDate, endDate: trip.endDate, months: tripMonths(trip.startDate, trip.endDate) },
    vehicle: { weightT: v.weightT, heightM: v.heightM, lengthM: Math.max(v.lengthM, v.lengthWithRackM ?? 0), widthM: v.widthM },
    pets: tripPets(trip).map(({ species, name, breed, weightKg }) => ({ species, name, breed, weightKg })),
  };
}
