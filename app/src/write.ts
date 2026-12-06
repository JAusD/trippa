import { deleteDoc, doc, writeBatch } from "firebase/firestore";
import type { Change } from "@trippa/shared/browser";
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
    if (changes.length === 1 && changes[0]!.op === "delete") {
      await deleteDoc(doc(fb.db, "trips", tripId, changes[0]!.kind, changes[0]!.id));
      return;
    }
    const batch = writeBatch(fb.db);
    for (const c of changes) {
      const ref = doc(fb.db, "trips", tripId, c.kind, c.op === "put" ? c.item.id : c.id);
      if (c.op === "put") batch.set(ref, clean(c.item));
      else batch.delete(ref);
    }
    await batch.commit();
    return;
  }
  for (const c of changes) {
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

/** Zod-Fehlermeldungen (JSON-Liste) in einen kurzen Satz verwandeln. */
export function readableError(msg: string): string {
  try {
    const issues = JSON.parse(msg) as { path: (string | number)[]; message: string }[];
    if (Array.isArray(issues)) return issues.map((i) => `${i.path.join(".") || "Eintrag"}: ${i.message}`).join("; ");
  } catch { /* kein JSON */ }
  return msg;
}
