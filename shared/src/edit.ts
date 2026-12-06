import { applyPatch } from "./store.js";
import { PinchCheck, Poi, Stage, Stay, slugify, type ItemKind, type ItemOf, type OsmFinding, type TripBundle } from "./schema.js";
import { matchPinchCheck, pinchId, sectionPoints } from "./pinch.js";
import { fmtDriveTime, toStageRoute, type RouteResult } from "./routing.js";

/**
 * Bearbeitungsschritte ohne Speicherzugriff (laufen im Browser und in Node).
 * Jede Funktion liefert die Liste der Änderungen; das Speichern übernimmt der Aufrufer.
 */
export type Change =
  | { op: "put"; kind: ItemKind; item: ItemOf<ItemKind> }
  | { op: "delete"; kind: ItemKind; id: string };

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
  const routes = [...st.routes.filter((x) => !(x.provider === sr.provider && x.weightT === sr.weightT)), sr]
    .sort((a, c) => c.weightT - a.weightT);
  const main = sr.weightT === b.trip.vehicle.weightT ? { km: Math.round(sr.km), driveTime: fmtDriveTime(sr.minutes) } : {};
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

/** Wendet Änderungen auf ein Bündel im Speicher an (für sofortige Anzeige und Tests). */
export function applyChanges(b: TripBundle, changes: Change[]): TripBundle {
  const next: TripBundle = { trip: b.trip, stages: [...b.stages], stays: [...b.stays], pois: [...b.pois] };
  for (const c of changes) {
    const list = next[c.kind] as { id: string }[];
    const id = c.op === "put" ? c.item.id : c.id;
    const i = list.findIndex((x) => x.id === id);
    if (c.op === "delete") { if (i >= 0) list.splice(i, 1); continue; }
    if (i >= 0) list[i] = c.item; else list.push(c.item);
  }
  next.stages.sort((a, b) => a.day - b.day);
  return next;
}
