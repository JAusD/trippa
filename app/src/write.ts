import { collection, deleteDoc, doc, getDocs, setDoc, writeBatch } from "firebase/firestore";
import { ITEM_KINDS, type Change, type Trip } from "@trippa/shared/browser";
import { dataMode } from "./data";
import { firebase } from "./firebase";

/** Entfernt undefined-Werte (Firestore lehnt sie ab). */
function clean<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

/**
 * Speichert eine Liste von Änderungen. Firestore: in einem Batch (alles oder nichts).
 * Lokal: nacheinander über den Entwicklungsserver, der jede Änderung noch einmal prüft.
 */
export async function save(tripId: string, changes: Change[]): Promise<void> {
  if (!changes.length) return;
  if (dataMode === "firestore") {
    const fb = firebase()!;
    const only = changes[0]!;
    if (changes.length === 1 && only.op === "delete") {
      await deleteDoc(doc(fb.db, "trips", tripId, only.kind, only.id));
      return;
    }
    const batch = writeBatch(fb.db);
    for (const c of changes) {
      if (c.op === "trip") { batch.set(doc(fb.db, "trips", tripId), clean(c.trip)); continue; }
      const ref = doc(fb.db, "trips", tripId, c.kind, c.op === "put" ? c.item.id : c.id);
      if (c.op === "put") batch.set(ref, clean(c.item));
      else batch.delete(ref);
    }
    await batch.commit();
    return;
  }
  for (const c of changes) {
    if (c.op === "trip") { await putTripLocal(c.trip); continue; }
    const id = c.op === "put" ? c.item.id : c.id;
    const r = await fetch(`/api/trips/${tripId}/${c.kind}/${id}`, {
      method: c.op === "put" ? "PUT" : "DELETE",
      headers: { "Content-Type": "application/json" },
      body: c.op === "put" ? JSON.stringify(c.item) : undefined,
    });
    if (!r.ok) {
      const e = await r.json().catch(() => ({}));
      throw new Error(readableError(e.error ?? `Fehler ${r.status}`));
    }
  }
}

async function putTripLocal(trip: Trip) {
  const r = await fetch(`/api/trips/${trip.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(trip) });
  if (!r.ok) {
    const e = await r.json().catch(() => ({}));
    throw new Error(readableError(e.error ?? `Fehler ${r.status}`));
  }
}

/** Legt eine neue Reise an (nur das Reisedokument; Etappen usw. folgen beim Bearbeiten). */
export async function createTrip(trip: Trip): Promise<void> {
  if (dataMode === "firestore") {
    await setDoc(doc(firebase()!.db, "trips", trip.id), clean(trip));
    return;
  }
  await putTripLocal(trip);
}

/**
 * Löscht eine Reise mit allem. Firestore: erst die Einträge (die Regeln prüfen dabei noch die
 * Mitgliedschaft im Reisedokument), dann das Reisedokument.
 */
export async function deleteTrip(tripId: string): Promise<void> {
  if (dataMode === "firestore") {
    const fb = firebase()!;
    const trip = doc(fb.db, "trips", tripId);
    for (const k of ITEM_KINDS) {
      const docs = (await getDocs(collection(trip, k))).docs;
      for (let i = 0; i < docs.length; i += 400) {
        const batch = writeBatch(fb.db);
        for (const d of docs.slice(i, i + 400)) batch.delete(d.ref);
        await batch.commit();
      }
    }
    await deleteDoc(trip);
    return;
  }
  const r = await fetch(`/api/trips/${tripId}`, { method: "DELETE" });
  if (!r.ok) throw new Error(`Löschen fehlgeschlagen (${r.status}).`);
}

/** Zod-Fehlermeldungen (JSON-Liste) in einen kurzen Satz verwandeln. */
export function readableError(msg: string): string {
  try {
    const issues = JSON.parse(msg) as { path: (string | number)[]; message: string }[];
    if (Array.isArray(issues)) return issues.map((i) => `${i.path.join(".") || "Eintrag"}: ${i.message}`).join("; ");
  } catch { /* kein JSON */ }
  return msg;
}
