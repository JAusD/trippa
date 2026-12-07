import { applyPatch, normalizeTrip } from "./store.js";
import {
  PinchCheck, Poi, Stage, Stay, Trip, TripSection, TripTask, VehicleProfile, DEFAULT_ROUTE_PREFS, slugify,
  type ItemKind, type ItemOf, type OsmFinding, type TripBundle,
} from "./schema.js";
import { DEFAULT_POI_CATEGORIES, DEFAULT_STAY_TYPES } from "./categories.js";
import { matchPinchCheck, pinchId, sectionPoints } from "./pinch.js";
import { defaultVehicle, fmtDriveTime, routeWeights, stageVehicle, toStageRoute, type RouteResult } from "./routing.js";

/**
 * Bearbeitungsschritte ohne Speicherzugriff (laufen im Browser und in Node).
 * Jede Funktion liefert die Liste der Änderungen; das Speichern übernimmt der Aufrufer.
 */
export type Change =
  | { op: "put"; kind: ItemKind; item: ItemOf<ItemKind> }
  | { op: "delete"; kind: ItemKind; id: string }
  /** Reisedokument ersetzen (Name, Zeitraum, Fahrzeugprofile …). */
  | { op: "trip"; trip: Trip };

const now = () => new Date().toISOString();

export function uniqueId(base: string, taken: { id: string }[]): string {
  const ids = new Set(taken.map((x) => x.id));
  let id = base, i = 2;
  while (ids.has(id)) id = `${base}-${i++}`;
  return id;
}

export const stageId = (day: number) => `tag-${String(day).padStart(2, "0")}`;

/** Neue Sehenswürdigkeit; `fields` ohne id/updatedAt/updatedBy. */
export function newPoi(b: TripBundle, fields: Record<string, unknown>, by: string): Poi {
  const name = String(fields.name ?? "");
  return Poi.parse({ ...fields, id: uniqueId(slugify(name), b.pois), updatedAt: now(), updatedBy: by });
}

/** Neuer Übernachtungsplatz; Park4Night-Plätze bekommen die ID p4n-<nummer>. */
export function newStay(b: TripBundle, fields: Record<string, unknown>, by: string): Stay {
  const src = fields.source as { kind?: string; id?: string } | undefined;
  const base = src?.kind === "park4night" && src.id ? `p4n-${src.id}` : slugify(String(fields.name ?? ""));
  if (base.startsWith("p4n-") && b.stays.some((s) => s.id === base)) throw new Error(`Park4Night-Platz ${src!.id} ist schon eingetragen.`);
  return Stay.parse({ ...fields, id: uniqueId(base, b.stays), updatedAt: now(), updatedBy: by });
}

/** Neue Etappe für den nächsten freien Tag (Datum aus dem Reisebeginn). */
export function newStage(b: TripBundle, by: string, day?: number): Stage {
  const d = day ?? Math.max(0, ...b.stages.map((s) => s.day)) + 1;
  if (b.stages.some((s) => s.day === d)) throw new Error(`Tag ${d} gibt es schon.`);
  const date = new Date(b.trip.startDate + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() + d - 1);
  return Stage.parse({ id: stageId(d), day: d, date: date.toISOString().slice(0, 10), title: `Tag ${d}`, updatedAt: now(), updatedBy: by });
}

/** Ändert einen Eintrag (Patch-Regeln wie im MCP-Server: null entfernt ein Feld). */
export function patchItem<K extends ItemKind>(b: TripBundle, kind: K, id: string, p: Record<string, unknown>, by: string): Change {
  const cur = (b[kind] as ItemOf<K>[]).find((x) => x.id === id);
  if (!cur) throw new Error(`${kind}/${id} nicht gefunden.`);
  return { op: "put", kind, item: applyPatch(kind, cur, p, by) };
}

/**
 * Plant eine Sehenswürdigkeit für einen Tag ein (oder mit day = null aus).
 * Eine Sehenswürdigkeit gehört höchstens zu einer Etappe; das Feld `day` wird mitgeführt.
 */
export function planPoi(b: TripBundle, poiId: string, day: number | null, by: string): Change[] {
  const poi = b.pois.find((p) => p.id === poiId);
  if (!poi) throw new Error(`POI ${poiId} nicht gefunden.`);
  if (day !== null && !b.stages.some((s) => s.day === day)) throw new Error(`Etappe für Tag ${day} gibt es nicht.`);
  const out: Change[] = [];
  for (const s of b.stages) {
    const has = s.poiIds.includes(poiId);
    if (s.day === day && !has) out.push(patchItem(b, "stages", s.id, { poiIds: [...s.poiIds, poiId] }, by));
    if (s.day !== day && has) out.push(patchItem(b, "stages", s.id, { poiIds: s.poiIds.filter((x) => x !== poiId) }, by));
  }
  if ((poi.day ?? null) !== day) out.push(patchItem(b, "pois", poiId, { day }, by));
  return out;
}

/** Setzt den Nachtplatz einer Etappe (stayId = null entfernt ihn). */
export function setNight(b: TripBundle, day: number, stayId: string | null, by: string): Change[] {
  const st = b.stages.find((s) => s.day === day);
  if (!st) throw new Error(`Etappe für Tag ${day} gibt es nicht.`);
  if (stayId && !b.stays.some((s) => s.id === stayId)) throw new Error(`Platz ${stayId} nicht gefunden.`);
  if ((st.stayId ?? null) === stayId) return [];
  return [patchItem(b, "stages", st.id, { stayId }, by)];
}

/**
 * Speichert eine berechnete Route an der Etappe (ersetzt die Route gleichen Anbieters und Gewichts).
 * Mit dem zulässigen Gesamtgewicht gerechnet, übernimmt sie auch km und Fahrzeit der Etappe.
 * HERE-Routen werfen hier, weil sie nicht dauerhaft gespeichert werden dürfen.
 */
export function storeRoute(b: TripBundle, day: number, r: RouteResult, by: string): Change {
  const st = b.stages.find((s) => s.day === day);
  if (!st) throw new Error(`Etappe für Tag ${day} gibt es nicht.`);
  const sr = toStageRoute(r);
  const v = stageVehicle(b, st);
  // Routen mit Gewichten, die zum Profil der Etappe nicht (mehr) passen, fallen weg (z. B. nach Profilwechsel).
  const weights = new Set(routeWeights(v));
  const routes = [...st.routes.filter((x) => weights.has(x.weightT) && !(x.provider === sr.provider && x.weightT === sr.weightT)), sr]
    .sort((a, c) => c.weightT - a.weightT);
  const main = sr.weightT === v.weightT ? { km: Math.round(sr.km), driveTime: fmtDriveTime(sr.minutes) } : {};
  return patchItem(b, "stages", st.id, { routes, ...main }, by);
}

function stageOf(b: TripBundle, day: number): Stage {
  const st = b.stages.find((s) => s.day === day);
  if (!st) throw new Error(`Etappe für Tag ${day} gibt es nicht.`);
  return st;
}

/**
 * Legt einen Rechercheauftrag zu einer Engstelle an (oder erneuert ihn: Status wieder offen, alte Antwort entfällt).
 * Gespeichert werden Anfang, Mitte und Ende des Abschnitts, Straßennamen und der OSM-Befund.
 */
export function requestPinchCheck(b: TripBundle, day: number, d: {
  provider: PinchCheck["provider"]; lightT: number; heavyT: number; km: number; coords: [number, number][];
  roads?: string[]; osm?: OsmFinding[]; note?: string;
}, by: string): Change {
  const st = stageOf(b, day);
  const pts = sectionPoints(d.coords);
  const old = matchPinchCheck(st.pinchChecks, d);
  const check = PinchCheck.parse({
    id: old?.id ?? pinchId(d.provider, d.lightT, pts.mid),
    provider: d.provider, lightT: d.lightT, heavyT: d.heavyT, km: d.km, ...pts,
    roads: d.roads ?? old?.roads ?? [], osm: d.osm ?? old?.osm ?? [],
    ...(d.note?.trim() ? { note: d.note.trim() } : {}),
    status: "offen", requestedAt: now(), requestedBy: by,
  });
  return patchItem(b, "stages", st.id, { pinchChecks: [...st.pinchChecks.filter((c) => c.id !== check.id), check] }, by);
}

/** Trägt das Ergebnis einer Recherche ein und setzt den Auftrag auf erledigt. */
export function answerPinchCheck(b: TripBundle, day: number, checkId: string, a: {
  summary: string; cause: NonNullable<PinchCheck["answer"]>["cause"]; relevant: NonNullable<PinchCheck["answer"]>["relevant"];
  validUntil?: string; sources?: { label: string; url: string }[];
}, by: string): Change {
  const st = stageOf(b, day);
  const cur = st.pinchChecks.find((c) => c.id === checkId);
  if (!cur) throw new Error(`Rechercheauftrag ${checkId} an Tag ${day} nicht gefunden.`);
  const next = PinchCheck.parse({
    ...cur, status: "erledigt",
    answer: { summary: a.summary, cause: a.cause, relevant: a.relevant, ...(a.validUntil ? { validUntil: a.validUntil } : {}), sources: a.sources ?? [], answeredAt: now(), answeredBy: by },
  });
  return patchItem(b, "stages", st.id, { pinchChecks: st.pinchChecks.map((c) => (c.id === checkId ? next : c)) }, by);
}

/** Entfernt einen Rechercheauftrag. */
export function dropPinchCheck(b: TripBundle, day: number, checkId: string, by: string): Change {
  const st = stageOf(b, day);
  if (!st.pinchChecks.some((c) => c.id === checkId)) throw new Error(`Rechercheauftrag ${checkId} an Tag ${day} nicht gefunden.`);
  return patchItem(b, "stages", st.id, { pinchChecks: st.pinchChecks.filter((c) => c.id !== checkId) }, by);
}

/** Löscht einen Eintrag und entfernt Verweise darauf aus den Etappen. */
export function remove(b: TripBundle, kind: ItemKind, id: string, by: string): Change[] {
  if (!(b[kind] as { id: string }[]).some((x) => x.id === id)) throw new Error(`${kind}/${id} nicht gefunden.`);
  const out: Change[] = [{ op: "delete", kind, id }];
  for (const s of b.stages) {
    if (kind === "pois" && s.poiIds.includes(id)) out.push(patchItem(b, "stages", s.id, { poiIds: s.poiIds.filter((x) => x !== id) }, by));
    if (kind === "stays" && s.stayId === id) out.push(patchItem(b, "stages", s.id, { stayId: null }, by));
  }
  if (kind === "stages") {
    const day = b.stages.find((s) => s.id === id)!.day;
    for (const p of b.pois) if (p.day === day) out.push(patchItem(b, "pois", p.id, { day: null }, by));
  }
  return out;
}

// ---------- Reisen ----------

/**
 * Reisedokument mit Änderungen; prüft gegen das Schema und setzt updatedAt/updatedBy.
 * `vehicle` spiegelt immer die Maße des Standardprofils (für ältere App- und MCP-Versionen).
 */
export function tripWith(trip: Trip, patch: Partial<Trip>, by: string): Trip {
  const t = normalizeTrip({ ...trip, ...patch });
  checkSections(t.sections);
  const { id: _i, name: _n, prefs: _p, ...dims } = defaultVehicle(t);
  return Trip.parse({ ...t, vehicle: dims, updatedAt: now(), updatedBy: by });
}

export function patchTrip(b: TripBundle, patch: Partial<Trip>, by: string): Change {
  if (patch.startDate && patch.endDate && patch.endDate < patch.startDate) throw new Error("Das Ende liegt vor dem Beginn.");
  return { op: "trip", trip: tripWith(b.trip, patch, by) };
}

/**
 * Neue, leere Reise. Mit Vorlage (z. B. der gerade offenen Reise) werden Fahrzeugprofile, Kategorien,
 * Platztypen, Mitglieder und Standardkarte übernommen; sonst Standardwerte.
 */
export function newTrip(f: { name: string; startDate: string; endDate: string; note?: string }, taken: { id: string }[], by: string, template?: Trip): Trip {
  if (!f.name.trim()) throw new Error("Bitte einen Namen eingeben.");
  if (!f.startDate || !f.endDate) throw new Error("Bitte Beginn und Ende angeben.");
  if (f.endDate < f.startDate) throw new Error("Das Ende liegt vor dem Beginn.");
  const tpl = template ? normalizeTrip(template) : undefined;
  const members = [...new Set([...(tpl?.members ?? []), ...(by.includes("@") ? [by] : [])])];
  const base = {
    id: uniqueId(slugify(f.name), taken), name: f.name.trim(), startDate: f.startDate, endDate: f.endDate,
    ...(f.note?.trim() ? { note: f.note.trim() } : {}),
    members, defaultMap: tpl?.defaultMap ?? "google",
    poiCategories: tpl?.poiCategories ?? DEFAULT_POI_CATEGORIES, stayTypes: tpl?.stayTypes ?? DEFAULT_STAY_TYPES,
    vehicles: tpl?.vehicles ?? [], defaultVehicleId: tpl?.defaultVehicleId,
  };
  return tripWith(base as Trip, {}, by);
}

/** Werte für ein neues Profil (Maße wie das Standardprofil der Reise, ohne Wünsche). */
export function vehicleTemplate(b: TripBundle): Omit<VehicleProfile, "id"> {
  const { id: _i, ...d } = defaultVehicle(b.trip);
  return { ...d, name: "", prefs: { ...DEFAULT_ROUTE_PREFS } };
}

/**
 * Legt ein Fahrzeugprofil an (ohne id) oder ersetzt es (mit id). `makeDefault` macht es zum Standard der Reise.
 * Ändern sich Maße oder Wünsche, zeigt die App die Routen der betroffenen Etappen als veraltet.
 */
export function putVehicle(b: TripBundle, v: Omit<VehicleProfile, "id"> & { id?: string }, by: string, makeDefault = false): Change {
  const t = normalizeTrip(b.trip);
  if (!v.name?.trim()) throw new Error("Bitte einen Namen für das Fahrzeug eingeben.");
  const id = v.id ?? uniqueId(slugify(v.name), t.vehicles);
  const prof = VehicleProfile.parse({ ...v, id, name: v.name.trim() });
  const vehicles = t.vehicles.some((x) => x.id === id) ? t.vehicles.map((x) => (x.id === id ? prof : x)) : [...t.vehicles, prof];
  return { op: "trip", trip: tripWith(t, { vehicles, ...(makeDefault ? { defaultVehicleId: id } : {}) }, by) };
}

/** Löscht ein Profil; Etappen, die es nutzten, fahren danach mit dem Standardprofil. Das letzte Profil bleibt. */
export function deleteVehicle(b: TripBundle, id: string, by: string): Change[] {
  const t = normalizeTrip(b.trip);
  if (!t.vehicles.some((v) => v.id === id)) throw new Error(`Fahrzeug ${id} nicht gefunden.`);
  if (t.vehicles.length === 1) throw new Error("Das letzte Fahrzeug kann nicht gelöscht werden.");
  const vehicles = t.vehicles.filter((v) => v.id !== id);
  const out: Change[] = [{ op: "trip", trip: tripWith(t, { vehicles, defaultVehicleId: t.defaultVehicleId === id ? vehicles[0]!.id : t.defaultVehicleId }, by) }];
  for (const s of b.stages) if (s.vehicleId === id) out.push(patchItem(b, "stages", s.id, { vehicleId: null }, by));
  return out;
}

/** Fahrzeug einer Etappe wählen (null = Standardprofil der Reise). */
export function setStageVehicle(b: TripBundle, day: number, vehicleId: string | null, by: string): Change[] {
  const st = b.stages.find((s) => s.day === day);
  if (!st) throw new Error(`Etappe für Tag ${day} gibt es nicht.`);
  if (vehicleId && !normalizeTrip(b.trip).vehicles.some((v) => v.id === vehicleId)) throw new Error(`Fahrzeug ${vehicleId} nicht gefunden.`);
  if ((st.vehicleId ?? null) === vehicleId) return [];
  return [patchItem(b, "stages", st.id, { vehicleId }, by)];
}

// ---------- Abschnitte ----------

/** Abschnitte brauchen eindeutige IDs und Starttage. */
function checkSections(all: TripSection[]) {
  const ids = new Set<string>(), days = new Map<number, string>();
  for (const s of all) {
    if (ids.has(s.id)) throw new Error(`Abschnitt ${s.id} gibt es doppelt.`);
    const other = days.get(s.startDay);
    if (other) throw new Error(`„${s.name}“ und „${other}“ beginnen beide an Tag ${s.startDay}.`);
    ids.add(s.id); days.set(s.startDay, s.name);
  }
}

/** Werte eines Abschnitts aus dem Formular; leere Listen und Texte heißen „wie die Reise“. */
export interface SectionFields {
  id?: string; name: string; startDay: number; countries?: string[]; map?: string;
  routeProviders?: TripSection["routeProviders"]; staySources?: TripSection["staySources"]; note?: string;
}

/**
 * Legt einen Abschnitt an (ohne id) oder ersetzt ihn (mit id). Er reicht bis zum Tag vor dem nächsten Abschnitt.
 * Länderkürzel werden großgeschrieben; leere Angaben entfallen (dann gilt die Einstellung der Reise).
 */
export function putSection(b: TripBundle, f: SectionFields, by: string): Change {
  const t = normalizeTrip(b.trip);
  if (!f.name?.trim()) throw new Error("Bitte einen Namen für den Abschnitt eingeben.");
  if (!Number.isInteger(f.startDay) || f.startDay < 1) throw new Error("Bitte den ersten Tag des Abschnitts wählen.");
  const id = f.id ?? uniqueId(slugify(f.name), t.sections);
  const countries = [...new Set((f.countries ?? []).map((c) => c.trim().toUpperCase()).filter(Boolean))];
  const sec = TripSection.parse({
    id, name: f.name.trim(), startDay: f.startDay, countries,
    ...(f.map ? { map: f.map } : {}),
    ...(f.routeProviders?.length ? { routeProviders: f.routeProviders } : {}),
    ...(f.staySources?.length ? { staySources: f.staySources } : {}),
    ...(f.note?.trim() ? { note: f.note.trim() } : {}),
  });
  const sections = t.sections.some((x) => x.id === id) ? t.sections.map((x) => (x.id === id ? sec : x)) : [...t.sections, sec];
  return { op: "trip", trip: tripWith(t, { sections }, by) };
}

/** Löscht einen Abschnitt; seine Etappen gehören danach zum vorigen Abschnitt (oder zu keinem). */
export function deleteSection(b: TripBundle, id: string, by: string): Change {
  const t = normalizeTrip(b.trip);
  if (!t.sections.some((x) => x.id === id)) throw new Error(`Abschnitt ${id} nicht gefunden.`);
  return { op: "trip", trip: tripWith(t, { sections: t.sections.filter((x) => x.id !== id) }, by) };
}

// ---------- Aufgaben ----------

/**
 * Status einer Aufgabe setzen. Vorschläge aus der Landesinfo (noch nicht in `trip.tasks`) werden dabei
 * gespeichert; `proposal` ist dann die vorgeschlagene Aufgabe (siehe tripTasks in tasks.ts).
 */
export function setTaskStatus(b: TripBundle, id: string, status: TripTask["status"], by: string, proposal?: TripTask): Change {
  const t = normalizeTrip(b.trip);
  const cur = t.tasks.find((x) => x.id === id) ?? (proposal?.id === id ? proposal : undefined);
  if (!cur) throw new Error(`Aufgabe ${id} nicht gefunden.`);
  const done = status === "offen" ? {} : { doneAt: now(), doneBy: by };
  const { doneAt: _a, doneBy: _b, ...rest } = cur;
  const next = TripTask.parse({ ...rest, status, ...done });
  const tasks = t.tasks.some((x) => x.id === id) ? t.tasks.map((x) => (x.id === id ? next : x)) : [...t.tasks, next];
  return { op: "trip", trip: tripWith(t, { tasks }, by) };
}

/** Eigene Aufgabe anlegen. */
export function addTask(b: TripBundle, f: { text: string; when?: TripTask["when"] }, by: string): Change {
  const t = normalizeTrip(b.trip);
  const text = f.text.trim();
  if (!text) throw new Error("Bitte die Aufgabe eingeben.");
  const task = TripTask.parse({ id: uniqueId(`aufgabe-${slugify(text).slice(0, 40)}`, t.tasks), text, when: f.when ?? "vorher" });
  return { op: "trip", trip: tripWith(t, { tasks: [...t.tasks, task] }, by) };
}

/** Eigene Aufgabe löschen. Aufgaben aus der Landesinfo werden nicht gelöscht, sondern als „entfällt“ markiert. */
export function deleteTask(b: TripBundle, id: string, by: string): Change {
  const t = normalizeTrip(b.trip);
  const cur = t.tasks.find((x) => x.id === id);
  if (!cur) throw new Error(`Aufgabe ${id} nicht gefunden.`);
  if (cur.source) throw new Error("Aufgaben aus der Landesinfo lassen sich nur als „entfällt“ markieren.");
  return { op: "trip", trip: tripWith(t, { tasks: t.tasks.filter((x) => x.id !== id) }, by) };
}

/** Wendet Änderungen auf ein Bündel im Speicher an (für sofortige Anzeige und Tests). */
export function applyChanges(b: TripBundle, changes: Change[]): TripBundle {
  const next: TripBundle = { trip: b.trip, stages: [...b.stages], stays: [...b.stays], pois: [...b.pois] };
  for (const c of changes) {
    if (c.op === "trip") { next.trip = c.trip; continue; }
    const list = next[c.kind] as { id: string }[];
    const id = c.op === "put" ? c.item.id : c.id;
    const i = list.findIndex((x) => x.id === id);
    if (c.op === "delete") { if (i >= 0) list.splice(i, 1); continue; }
    if (i >= 0) list[i] = c.item; else list.push(c.item);
  }
  next.stages.sort((a, b) => a.day - b.day);
  return next;
}
