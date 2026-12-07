import { countryFor } from "./country-data.js";
import { noteMatches, type NoteFilter } from "./countries.js";
import type { CountryNote } from "./schema.js";
import { tripMonths, type TripCountry } from "./country-geo.js";
import { tripPets } from "./edit.js";
import { defaultVehicle } from "./routing.js";
import type { Trip, TripTask } from "./schema.js";

/**
 * Aufgabenliste einer Reise. Sie speist sich aus zwei Quellen:
 * - Hinweise der Landesinfo mit `todo` für die Länder der Reise (Vorschläge, ungespeichert bis zum Abhaken),
 * - eigene Aufgaben in `trip.tasks`.
 * Abhaken und Hinzufügen: setTaskStatus, addTask, deleteTask in edit.ts.
 */

/** ID der Aufgabe zu einem Landesinfo-Hinweis. */
export const noteTaskId = (noteId: string) => `land-${noteId}`;

export interface TaskItem {
  task: TripTask;
  /** Hinweis der Landesinfo, aus dem die Aufgabe stammt. */
  note?: CountryNote;
  countryName?: string;
  /** Noch nicht gespeichert (Vorschlag aus der Landesinfo). */
  suggested: boolean;
}

/** Aufgabe aus einem Landesinfo-Hinweis. */
export function taskFromNote(country: string, n: CountryNote): TripTask {
  return { id: noteTaskId(n.id), text: n.todo!.text, status: "offen", when: n.todo!.when, source: { country, noteId: n.id } };
}

/** Passt ein Hinweis zu den Teilgebieten, die die Reise berührt? Ohne bekannte Teilgebiete: ja. */
function inRegions(n: CountryNote, tc: TripCountry): boolean {
  return !n.region || tc.regions.length === 0 || tc.regions.includes(n.region);
}

/**
 * Alle Aufgaben der Reise: gespeicherte und vorgeschlagene, offene zuerst, dann „vorher“ vor „unterwegs“.
 */
export function tripTasks(trip: Pick<Trip, "tasks"> & { countryInfo?: Trip["countryInfo"] }, countries: TripCountry[], filter?: NoteFilter): TaskItem[] {
  const stored = new Map((trip.tasks ?? []).map((t) => [t.id, t]));
  const out: TaskItem[] = [];
  const seen = new Set<string>();
  for (const tc of countries) {
    const c = countryFor(tc.id, trip);
    if (!c) continue;
    for (const n of c.notes) {
      if (!n.todo || !noteMatches(n, filter) || !inRegions(n, tc)) continue;
      const id = noteTaskId(n.id);
      if (seen.has(id)) continue;
      seen.add(id);
      const s = stored.get(id);
      out.push({ task: s ?? taskFromNote(c.id, n), note: n, countryName: c.name, suggested: !s });
    }
  }
  for (const t of trip.tasks ?? []) {
    if (seen.has(t.id)) continue;
    const c = t.source ? countryFor(t.source.country, trip) : undefined;
    out.push({ task: t, note: c?.notes.find((n) => n.id === t.source?.noteId), countryName: c?.name, suggested: false });
  }
  const rank = (i: TaskItem) => (i.task.status === "offen" ? 0 : 1) * 2 + (i.task.when === "vorher" ? 0 : 1);
  return out.sort((a, b) => rank(a) - rank(b));
}

/** Anzahl offener Aufgaben (für den Knopf in der Titelleiste). */
export const openTaskCount = (items: TaskItem[]) => items.filter((i) => i.task.status === "offen").length;

/** Filter für Landesinfo und Aufgaben: Gewicht des Standardfahrzeugs, Haustiere, Reisemonate. */
export function tripNoteFilter(trip: Trip): NoteFilter {
  const pets = tripPets(trip).map(({ species, name, breed, weightKg }) => ({ species, name, breed, weightKg }));
  return { weightT: defaultVehicle(trip).weightT, dog: pets.some((p) => p.species === "hund"), pets, months: tripMonths(trip.startDate, trip.endDate) };
}
